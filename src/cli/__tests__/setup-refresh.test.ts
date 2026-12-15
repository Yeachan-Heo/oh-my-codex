import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setup } from "../setup.js";
import { writeSessionStart } from "../../hooks/session.js";
import TOML from "@iarna/toml";
import {
  buildManagedCodexHookTrustState,
  buildManagedCodexHooksConfig,
  planManagedCodexHooksRemoval,
} from "../../config/codex-hooks.js";
import { upsertManagedCodexHookTrustState } from "../../config/generator.js";

const TEST_CODEX_PROBES = {
  installMode: "legacy",
  codexFeaturesProbe: () => null,
  codexVersionProbe: () => null,
} satisfies Parameters<typeof setup>[0];

const EXPECTED_PROJECT_GITIGNORE = [
  ".omx/",
  ".omx-state-locks/",
  ".omx-state-locks.identity.json",
  ".codex/*",
  "!.codex/agents/",
  "!.codex/agents/**",
  "!.codex/skills/",
  "!.codex/skills/**",
  ".codex/skills/.system/**",
  "!.codex/prompts/",
  "!.codex/prompts/**",
].join("\n") + "\n";

const EXPECTED_PROJECT_GITIGNORE_WITHOUT_OMX = [
  ".omx-state-locks/",
  ".omx-state-locks.identity.json",
  ".codex/*",
  "!.codex/agents/",
  "!.codex/agents/**",
  "!.codex/skills/",
  "!.codex/skills/**",
  ".codex/skills/.system/**",
  "!.codex/prompts/",
  "!.codex/prompts/**",
].join("\n") + "\n";

async function runSetupWithCapturedLogs(
  cwd: string,
  options: Parameters<typeof setup>[0],
): Promise<string> {
  const previousCwd = process.cwd();
  const logs: string[] = [];
  const originalLog = console.log;
  process.chdir(cwd);
  console.log = (...args: unknown[]) => {
    logs.push(args.map((arg) => String(arg)).join(" "));
  };
  try {
    await setup({ ...TEST_CODEX_PROBES, ...options });
    return logs.join("\n");
  } finally {
    console.log = originalLog;
    process.chdir(previousCwd);
  }
}

describe("omx setup refresh summary and dry-run behavior", () => {
  async function runSetupInTempDir(
    wd: string,
    options: Parameters<typeof setup>[0],
  ): Promise<void> {
    const previousCwd = process.cwd();
    process.chdir(wd);
    try {
      await setup({ ...TEST_CODEX_PROBES, ...options });
    } finally {
      process.chdir(previousCwd);
    }
  }

  it("prints per-category summary and verbose changed-file detail", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await runSetupInTempDir(wd, { scope: "project" });

      const skillPath = join(wd, ".codex", "skills", "omx-setup", "SKILL.md");
      await writeFile(skillPath, "# locally modified omx-setup\n");

      const output = await runSetupWithCapturedLogs(wd, {
        scope: "project",
        verbose: true,
      });
      assert.match(output, /Setup refresh summary:/);
      assert.match(output, /prompts: updated=/);
      assert.match(output, /skills: updated=/);
      assert.match(output, /native_agents: updated=/);
      assert.match(output, /agents_md: updated=/);
      assert.match(output, /config: updated=/);
      assert.match(output, /updated skill omx-setup\/SKILL\.md/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("does not overwrite or create backups during dry-run", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await runSetupInTempDir(wd, { scope: "project" });

      const skillPath = join(wd, ".codex", "skills", "omx-setup", "SKILL.md");
      const customized = "# locally modified omx-setup\n";
      await writeFile(skillPath, customized);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: "project",
        dryRun: true,
      });
      assert.equal(await readFile(skillPath, "utf-8"), customized);
      assert.equal(existsSync(join(wd, ".omx", "backups", "setup")), false);
      assert.match(output, /skills: updated=/);
      assert.match(output, /skills: .*backed_up=1/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("creates .gitignore with OMX project ignore rules during project-scoped setup", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await runSetupInTempDir(wd, { scope: "project" });

      assert.equal(
        await readFile(join(wd, ".gitignore"), "utf-8"),
        EXPECTED_PROJECT_GITIGNORE,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("installs goal workflow skills during project-scoped legacy setup", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await runSetupInTempDir(wd, { scope: "project", installMode: "legacy" });

      for (const skillName of [
        "performance-goal",
        "ultragoal",
      ]) {
        const skillPath = join(wd, ".codex", "skills", skillName, "SKILL.md");
        assert.equal(
          existsSync(skillPath),
          true,
          `expected omx setup to install ${skillName}`,
        );
        assert.match(await readFile(skillPath, "utf-8"), /^description: "\[OMX\] /m);
      }

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.match(config, /^goals = true$/m);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("omits Team skills and generated guidance when Team mode is disabled", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-no-team-"));
    try {
      await runSetupInTempDir(wd, {
        scope: "project",
        installMode: "legacy",
        teamMode: "disabled",
      });

      for (const skillName of [
        "plan",
        "ultragoal",
        "code-review",
        "ultraqa",
      ]) {
        assert.equal(
          existsSync(join(wd, ".codex", "skills", skillName, "SKILL.md")),
          true,
          `expected disabled Team setup to preserve ${skillName}`,
        );
      }
      assert.equal(existsSync(join(wd, ".codex", "skills", "team", "SKILL.md")), false);
      assert.equal(existsSync(join(wd, ".codex", "skills", "worker", "SKILL.md")), false);
      assert.equal(existsSync(join(wd, ".codex", "prompts", "team-executor.md")), false);
      assert.equal(existsSync(join(wd, ".codex", "agents", "team-executor.toml")), false);
      assert.equal(existsSync(join(wd, ".codex", "agents", "executor.toml")), true);

      const persisted = JSON.parse(
        await readFile(join(wd, ".omx", "setup-scope.json"), "utf-8"),
      ) as { teamMode?: string };
      assert.equal(persisted.teamMode, "disabled");

      const agents = await readFile(join(wd, "AGENTS.md"), "utf-8");
      assert.doesNotMatch(agents, /\$team/);
      assert.doesNotMatch(agents, /<team_(?:compositions|pipeline|model_resolution)>/);
      assert.doesNotMatch(agents, /\bTeam mode\b/);
      assert.doesNotMatch(agents, /\bteam-executor\b/);
      assert.match(agents, /\$ultragoal/);
      assert.match(agents, /understand -> execute -> verify -> report/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  for (const wrapped of [false, true]) {
    it(`preserves ${wrapped ? "repository text" : "inline policy"} across repeated Team opt-out refreshes`, async () => {
      const wd = await mkdtemp(join(tmpdir(), "omx-team-preserve-"));
      try {
        const path = join(wd, "AGENTS.md");
        const policy = "<!-- USER:OMX:POLICY:START -->\r\nKeep this rule.\r\n<!-- USER:OMX:POLICY:END -->";
        await runSetupInTempDir(wd, { scope: "project", teamMode: "enabled" });
        const generated = await readFile(path, "utf8");
        assert.match(generated, /\$team/);
        const prefix = "# Local rules\r\n<!-- OMX:AGENTS:START -->\n";
        const suffix = "<!-- OMX:AGENTS:END -->\r\nRepository notes.";
        const withPolicy = `${generated}\n${policy}\n`;
        await writeFile(path, wrapped ? prefix + withPolicy + suffix : withPolicy);

        const options = { scope: "project", teamMode: "disabled", mergeAgents: false } as const;
        await runSetupInTempDir(wd, options);
        const refreshed = await readFile(path, "utf8");
        assert.doesNotMatch(refreshed, /\$team/);
        assert.equal(refreshed.split(policy).length, 2);
        if (wrapped) {
          assert.ok(refreshed.startsWith(prefix));
          assert.ok(refreshed.endsWith(suffix));
        }
        await runSetupInTempDir(wd, { ...options, force: true });
        assert.equal(await readFile(path, "utf8"), refreshed);

        await writeSessionStart(wd, "sess-team-refresh");
        const output = await runSetupWithCapturedLogs(wd, options);
        assert.ok(output.includes("agents_md: updated=0, unchanged=1, backed_up=0, skipped=0"));
        assert.equal(await readFile(path, "utf8"), refreshed);
      } finally {
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  it("removes managed Team guidance and role files when Team mode is disabled on refresh", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-disable-team-"));
    try {
      await runSetupInTempDir(wd, {
        scope: "project",
        installMode: "legacy",
        teamMode: "enabled",
      });
      assert.equal(existsSync(join(wd, ".codex", "prompts", "team-executor.md")), true);
      assert.equal(existsSync(join(wd, ".codex", "agents", "team-executor.toml")), true);
      assert.match(await readFile(join(wd, "AGENTS.md"), "utf-8"), /\$team/);

      await runSetupInTempDir(wd, {
        scope: "project",
        installMode: "legacy",
        teamMode: "disabled",
      });

      assert.equal(existsSync(join(wd, ".codex", "prompts", "team-executor.md")), false);
      assert.equal(existsSync(join(wd, ".codex", "agents", "team-executor.toml")), false);
      const agents = await readFile(join(wd, "AGENTS.md"), "utf-8");
      assert.doesNotMatch(agents, /\$team/);
      assert.doesNotMatch(agents, /<team_(?:compositions|pipeline|model_resolution)>/);
      assert.doesNotMatch(agents, /\bteam-executor\b/);
      assert.match(agents, /\$ralph/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("appends missing OMX project ignore rules to an existing project .gitignore without duplicating them", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await writeFile(join(wd, ".gitignore"), "node_modules/\n");

      await runSetupInTempDir(wd, { scope: "project" });
      await runSetupInTempDir(wd, { scope: "project" });

      const gitignore = await readFile(join(wd, ".gitignore"), "utf-8");
      assert.equal(gitignore, `node_modules/\n${EXPECTED_PROJECT_GITIGNORE}`);
      assert.equal(gitignore.match(/^\.omx\/$/gm)?.length ?? 0, 1);
      assert.equal(gitignore.match(/^\.omx-state-locks\/$/gm)?.length ?? 0, 1);
      assert.equal(gitignore.match(/^\.omx-state-locks\.identity\.json$/gm)?.length ?? 0, 1);
      assert.equal(gitignore.match(/^\.codex\/\*$/gm)?.length ?? 0, 1);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("does not add .omx/ to project .gitignore when Git already ignores it locally", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-local-ignore-"));
    try {
      const initResult = spawnSync("git", ["init", "-q"], { cwd: wd });
      assert.equal(initResult.status, 0);
      await writeFile(join(wd, ".gitignore"), "node_modules/\n");
      await writeFile(join(wd, ".git", "info", "exclude"), ".omx/\n");

      await runSetupInTempDir(wd, { scope: "project" });

      const gitignore = await readFile(join(wd, ".gitignore"), "utf-8");
      assert.equal(gitignore, `node_modules/\n${EXPECTED_PROJECT_GITIGNORE_WITHOUT_OMX}`);
      assert.equal(gitignore.match(/^\.omx\/$/gm)?.length ?? 0, 0);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("creates .gitignore without .omx/ when only local Git excludes already ignore it", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-local-ignore-"));
    try {
      const initResult = spawnSync("git", ["init", "-q"], { cwd: wd });
      assert.equal(initResult.status, 0);
      await writeFile(join(wd, ".git", "info", "exclude"), ".omx/\n");

      await runSetupInTempDir(wd, { scope: "project" });

      const gitignore = await readFile(join(wd, ".gitignore"), "utf-8");
      assert.equal(gitignore, EXPECTED_PROJECT_GITIGNORE_WITHOUT_OMX);
      assert.equal(gitignore.match(/^\.omx\/$/gm)?.length ?? 0, 0);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("creates .gitignore without .omx/ when global Git excludes already ignore it", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-global-ignore-"));
    const excludesFile = join(wd, "global-ignore");
    try {
      const initResult = spawnSync("git", ["init", "-q"], { cwd: wd });
      assert.equal(initResult.status, 0);
      await writeFile(excludesFile, ".omx/\n");
      const configResult = spawnSync(
        "git",
        ["config", "core.excludesfile", excludesFile],
        { cwd: wd },
      );
      assert.equal(configResult.status, 0);

      await runSetupInTempDir(wd, { scope: "project" });

      const gitignore = await readFile(join(wd, ".gitignore"), "utf-8");
      assert.equal(gitignore, EXPECTED_PROJECT_GITIGNORE_WITHOUT_OMX);
      assert.equal(gitignore.match(/^\.omx\/$/gm)?.length ?? 0, 0);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("ignores project-local config while keeping .codex agents, skills, and prompts trackable", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      const initResult = spawnSync("git", ["init", "-q"], { cwd: wd });
      assert.equal(initResult.status, 0);

      await runSetupInTempDir(wd, { scope: "project" });
      await mkdir(join(wd, ".codex", "skills", ".system"), { recursive: true });
      await writeFile(join(wd, ".codex", "agents", "local.toml"), "# local\n");
      await writeFile(join(wd, ".codex", "prompts", "local.md"), "# local\n");
      await writeFile(
        join(wd, ".codex", "skills", ".system", "cache.json"),
        "{}\n",
      );

      const status = spawnSync(
        "git",
        [
          "status",
          "--short",
          "--ignored",
          ".codex/config.toml",
          ".codex/agents/local.toml",
          ".codex/prompts/local.md",
          ".codex/skills/omx-setup/SKILL.md",
          ".codex/skills/.system/cache.json",
        ],
        { cwd: wd, encoding: "utf-8" },
      );
      assert.equal(status.status, 0);
      assert.match(status.stdout, /^!! \.codex\/config\.toml$/m);
      assert.match(status.stdout, /^\?\? \.codex\/agents\/local\.toml$/m);
      assert.match(status.stdout, /^\?\? \.codex\/prompts\/local\.md$/m);
      assert.match(status.stdout, /^\?\? \.codex\/skills\/omx-setup\/SKILL\.md$/m);
      assert.match(status.stdout, /^!! \.codex\/skills\/\.system\/cache\.json$/m);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("replaces legacy .codex/ ignores so the project allowlist can take effect", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await writeFile(join(wd, ".gitignore"), ".omx/\n.codex/\n");

      await runSetupInTempDir(wd, { scope: "project" });
      await runSetupInTempDir(wd, { scope: "project" });

      const gitignore = await readFile(join(wd, ".gitignore"), "utf-8");
      assert.equal(gitignore, EXPECTED_PROJECT_GITIGNORE);
      assert.equal(gitignore.match(/^\.codex\/$/gm)?.length ?? 0, 0);
      assert.equal(gitignore.match(/^\.omx-state-locks\/$/gm)?.length ?? 0, 1);
      assert.equal(gitignore.match(/^\.omx-state-locks\.identity\.json$/gm)?.length ?? 0, 1);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("creates backup files under the scope-specific setup backup root when refreshing modified managed files", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await runSetupInTempDir(wd, { scope: "project" });

      const promptPath = join(wd, ".codex", "prompts", "executor.md");
      const oldPrompt = "# local prompt\n";
      await writeFile(promptPath, oldPrompt);

      await runSetupInTempDir(wd, { scope: "project" });

      const backupsRoot = join(wd, ".omx", "backups", "setup");
      assert.equal(existsSync(backupsRoot), true);
      const timestamps = await readdir(backupsRoot);
      assert.ok(timestamps.length >= 1);
      const latestBackup = join(
        backupsRoot,
        timestamps.sort().at(-1)!,
        ".codex",
        "prompts",
        "executor.md",
      );
      assert.equal(existsSync(latestBackup), true);
      assert.equal(await readFile(latestBackup, "utf-8"), oldPrompt);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("offers an upgrade from gpt-5.3-codex to gpt-6.2-sol when accepted", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await mkdir(join(wd, ".codex"), { recursive: true });
      await writeFile(
        join(wd, ".codex", "config.toml"),
        [
          'model = "gpt-5.3-codex"',
          '# oh-my-codex seeded behavioral defaults (uninstall removes unchanged defaults)',
          "model_context_window = 250000",
          "model_auto_compact_token_limit = 200000",
          "# End oh-my-codex seeded behavioral defaults",
          "",
        ].join("\n"),
      );

      let promptCalls = 0;
      await runSetupInTempDir(wd, {
        scope: "project",
        modelUpgradePrompt: async (currentModel, targetModel) => {
          promptCalls += 1;
          assert.equal(currentModel, "gpt-5.3-codex");
          assert.equal(targetModel, "gpt-6.2-sol");
          return true;
        },
      });

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.equal(promptCalls, 1);
      assert.match(config, /^model = "gpt-6.2-sol"$/m);
      assert.doesNotMatch(config, /^model = "gpt-5\.3-codex"$/m);
      assert.doesNotMatch(config, /^model_context_window = 250000$/m);
      assert.doesNotMatch(config, /^model_auto_compact_token_limit = 200000$/m);
      assert.doesNotMatch(config, /seeded behavioral defaults/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("renders inherited custom provider rows from the accepted upgrade on first setup", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-provider-"));
    try {
      await mkdir(join(wd, ".codex"));
      await writeFile(join(wd, ".codex", "config.toml"), 'model_provider = "custom"\nmodel = "gpt-5.5"\n');
      await runSetupInTempDir(wd, { scope: "project", modelUpgradePrompt: async () => true });
      const guidance = await readFile(join(wd, "AGENTS.md"), "utf8");
      assert.match(guidance, /Native roles inherit the custom provider/);
      assert.match(guidance, /executor[^\n]*gpt-6\.2-sol/);
      await runSetupInTempDir(wd, { scope: "project" });
      assert.equal(await readFile(join(wd, "AGENTS.md"), "utf8"), guidance);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("offers an upgrade from gpt-5.5 to gpt-6.2-sol when accepted", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await mkdir(join(wd, ".codex"), { recursive: true });
      await writeFile(join(wd, ".codex", "config.toml"), 'model = "gpt-5.5"\n');

      await runSetupInTempDir(wd, {
        scope: "project",
        modelUpgradePrompt: async (currentModel, targetModel) => {
          assert.equal(currentModel, "gpt-5.5");
          assert.equal(targetModel, "gpt-6.2-sol");
          return true;
        },
      });

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.match(config, /^model = "gpt-6.2-sol"$/m);
      assert.doesNotMatch(config, /^model = "gpt-5\.5"$/m);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("preserves gpt-5.3-codex when the upgrade prompt is declined", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await mkdir(join(wd, ".codex"), { recursive: true });
      await writeFile(
        join(wd, ".codex", "config.toml"),
        'model = \"gpt-5.3-codex\"\n',
      );

      await runSetupInTempDir(wd, {
        scope: "project",
        modelUpgradePrompt: async () => false,
      });

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.match(config, /^model = "gpt-5\.3-codex"$/m);
      assert.doesNotMatch(config, /^model = "gpt-5\.6-sol"$/m);
      assert.doesNotMatch(config, /^model_context_window = 250000$/m);
      assert.doesNotMatch(config, /^model_auto_compact_token_limit = 200000$/m);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("preserves gpt-5.3-codex in non-interactive runs without prompting", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await mkdir(join(wd, ".codex"), { recursive: true });
      await writeFile(
        join(wd, ".codex", "config.toml"),
        'model = \"gpt-5.3-codex\"\n',
      );

      await runSetupInTempDir(wd, { scope: "project" });

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.match(config, /^model = "gpt-5\.3-codex"$/m);
      assert.doesNotMatch(config, /^model = "gpt-5\.6-sol"$/m);
      assert.doesNotMatch(config, /^model_context_window = 250000$/m);
      assert.doesNotMatch(config, /^model_auto_compact_token_limit = 200000$/m);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("seeds [tui].status_line for Codex CLI >= 0.107.0 while preserving an existing customization", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await mkdir(join(wd, ".codex"), { recursive: true });
      await writeFile(
        join(wd, ".codex", "config.toml"),
        ['model = "gpt-5.6-sol"', "", "[tui]", 'theme = "night"', 'status_line = ["git-branch"]', ""].join("\n"),
      );

      const output = await runSetupWithCapturedLogs(wd, {
        scope: "project",
        codexVersionProbe: () => "codex-cli 0.107.0",
      });

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.equal(config.match(/^\[tui\]$/gm)?.length ?? 0, 1);
      assert.match(config, /^theme = "night"$/m);
      assert.match(config, /^status_line = \["git-branch"\]$/m);
      assert.match(
        output,
        /StatusLine configured in config\.toml via \[tui\] section\./,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("seeds default [tui].status_line on fresh setup for Codex CLI >= 0.107.0", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });

      await runSetupInTempDir(wd, {
        scope: "project",
        codexVersionProbe: () => "codex-cli 0.107.0",
      });

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.equal(config.match(/^\[tui\]$/gm)?.length ?? 0, 1);
      assert.match(
        config,
        /^status_line = \["model-with-reasoning", "git-branch", "context-remaining", "total-input-tokens", "total-output-tokens", "five-hour-limit", "weekly-limit"\]$/m,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("keeps forced HUD config overwrite and generated status_line preset in sync", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await mkdir(join(wd, ".codex"), { recursive: true });
      await writeFile(
        join(wd, ".omx", "hud-config.json"),
        JSON.stringify({
          preset: "focused",
          statusLine: { preset: "minimal" },
        }),
      );
      await writeFile(
        join(wd, ".codex", "config.toml"),
        [
          "[tui]",
          "# omx:managed-status-line",
          'status_line = ["model-with-reasoning", "git-branch"]',
          "",
        ].join("\n"),
      );

      await runSetupInTempDir(wd, {
        scope: "project",
        force: true,
      });

      const hudConfig = JSON.parse(
        await readFile(join(wd, ".omx", "hud-config.json"), "utf-8"),
      ) as { preset?: unknown };
      assert.equal(hudConfig.preset, "focused");

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.match(
        config,
        /^status_line = \["model-with-reasoning", "git-branch", "context-remaining", "total-input-tokens", "total-output-tokens", "five-hour-limit", "weekly-limit"\]$/m,
      );
      assert.doesNotMatch(
        config,
        /^status_line = \["model-with-reasoning", "git-branch"\]$/m,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("preserves user-owned status_line during forced setup", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await mkdir(join(wd, ".codex"), { recursive: true });
      await writeFile(
        join(wd, ".omx", "hud-config.json"),
        JSON.stringify({
          preset: "focused",
          statusLine: { preset: "minimal" },
        }),
      );
      await writeFile(
        join(wd, ".codex", "config.toml"),
        [
          'model = "gpt-5.6-sol"',
          "",
          "[tui]",
          'theme = "night"',
          'status_line = ["git-branch"]',
          "",
        ].join("\n"),
      );

      await runSetupInTempDir(wd, {
        scope: "project",
        force: true,
        codexVersionProbe: () => "codex-cli 0.107.0",
      });

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.equal(config.match(/^\[tui\]$/gm)?.length ?? 0, 1);
      assert.match(config, /^theme = "night"$/m);
      assert.match(config, /^status_line = \["git-branch"\]$/m);
      assert.doesNotMatch(
        config,
        /^status_line = \["model-with-reasoning", "git-branch", "context-remaining"/m,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("keeps OMX-managed [tui] writes for older Codex CLI versions", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });

      const output = await runSetupWithCapturedLogs(wd, {
        scope: "project",
        codexVersionProbe: () => "codex-cli 0.106.0",
      });

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.match(config, /^\[tui\]$/m);
      assert.match(output, /StatusLine configured in config\.toml via \[tui\] section\./);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("syncs shared MCP registry entries into config.toml during setup", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      const registryPath = join(wd, "mcp-registry.json");
      await writeFile(
        registryPath,
        JSON.stringify({
          eslint: { command: "npx", args: ["@eslint/mcp@latest"], timeout: 9 },
        }),
      );

      await runSetupInTempDir(wd, {
        scope: "project",
        mcpMode: "compat",
        mcpRegistryCandidates: [registryPath],
      });

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.match(config, /oh-my-codex \(OMX\) Shared MCP Registry Sync/);
      assert.match(config, /^\[mcp_servers\.eslint\]$/m);
      assert.match(config, /^command = "npx"$/m);
      assert.match(config, /^startup_timeout_sec = 9$/m);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("syncs shared MCP registry entries during plugin-mode compat setup", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      const registryPath = join(wd, "mcp-registry.json");
      await writeFile(
        registryPath,
        JSON.stringify({
          eslint: { command: "npx", args: ["@eslint/mcp@latest"], timeout: 9 },
        }),
      );

      await runSetupInTempDir(wd, {
        scope: "project",
        installMode: "plugin",
        mcpMode: "compat",
        mcpRegistryCandidates: [registryPath],
      });

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.match(config, /oh-my-codex \(OMX\) Shared MCP Registry Sync/);
      assert.match(config, /^\[mcp_servers\.eslint\]$/m);
      assert.match(config, /^command = "npx"$/m);
      assert.match(config, /^startup_timeout_sec = 9$/m);
      assert.match(
        config,
        /^\[plugins\."oh-my-codex@oh-my-codex-local"\.mcp_servers\.omx_state\]$/m,
      );
      assert.match(config, /^enabled = true$/m);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("does not sync shared MCP registry entries without compat MCP mode", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      const registryPath = join(wd, "mcp-registry.json");
      await writeFile(
        registryPath,
        JSON.stringify({
          eslint: { command: "npx", args: ["@eslint/mcp@latest"], timeout: 9 },
        }),
      );

      await runSetupInTempDir(wd, {
        scope: "project",
        mcpRegistryCandidates: [registryPath],
      });

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.doesNotMatch(config, /oh-my-codex \(OMX\) Shared MCP Registry Sync/);
      assert.doesNotMatch(config, /^\[mcp_servers\.eslint\]$/m);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("backfills launcher-backed MCP startup timeouts during setup refresh", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await mkdir(join(wd, ".codex"), { recursive: true });
      await writeFile(
        join(wd, ".codex", "config.toml"),
        [
          '[mcp_servers.filesystem]',
          'command = "npx"',
          'args = ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]',
          "",
        ].join("\n"),
      );

      await runSetupInTempDir(wd, { scope: "project" });

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.match(config, /^\[mcp_servers\.filesystem\]$/m);
      assert.match(config, /^startup_timeout_sec = 15$/m);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("warns and preserves retired omx_team_run config until interactive removal is confirmed", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await mkdir(join(wd, ".codex"), { recursive: true });
      await writeFile(
        join(wd, ".codex", "config.toml"),
        [
          '[mcp_servers.omx_team_run]',
          'command = "node"',
          'args = ["./dist/cli/team-mcp.js"]',
          "",
        ].join("\n"),
      );

      const output = await runSetupWithCapturedLogs(wd, { scope: "project" });

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.match(
        output,
        /deprecated first-party OMX MCP registrations were detected but preserved/,
      );
      assert.match(config, /^\[mcp_servers\.omx_team_run\]$/m);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("syncs shared MCP registry entries into ~/.claude/settings.json for user scope", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    const previousHome = process.env.HOME;
    const previousCodexHome = process.env.CODEX_HOME;
    try {
      process.env.HOME = wd;
      delete process.env.CODEX_HOME;

      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await mkdir(join(wd, ".claude"), { recursive: true });
      await writeFile(
        join(wd, ".claude", "settings.json"),
        JSON.stringify(
          {
            uiTheme: "dark",
            mcpServers: {
              existing_server: {
                command: "custom-existing-server",
                args: ["serve"],
                enabled: true,
              },
            },
          },
          null,
          2,
        ),
      );
      const registryPath = join(wd, "mcp-registry.json");
      await writeFile(
        registryPath,
        JSON.stringify({
          existing_server: { command: "existing-server", args: ["mcp"] },
          eslint: {
            command: "npx",
            args: ["@eslint/mcp@latest"],
            enabled: false,
            approval_mode: "never",
          },
        }),
      );

      await runSetupInTempDir(wd, {
        scope: "user",
        mcpMode: "compat",
        mcpRegistryCandidates: [registryPath],
      });
      await runSetupInTempDir(wd, {
        scope: "user",
        mcpMode: "compat",
        mcpRegistryCandidates: [registryPath],
      });

      const settings = JSON.parse(
        await readFile(join(wd, ".claude", "settings.json"), "utf-8"),
      ) as {
        uiTheme?: string;
        mcpServers?: Record<
          string,
          {
            command: string;
            args: string[];
            enabled: boolean;
            approval_mode?: string;
          }
        >;
      };
      assert.equal(settings.uiTheme, "dark");
      assert.deepEqual(settings.mcpServers?.existing_server, {
        command: "custom-existing-server",
        args: ["serve"],
        enabled: true,
      });
      assert.deepEqual(settings.mcpServers?.eslint, {
        command: "npx",
        args: ["@eslint/mcp@latest"],
        enabled: false,
        approval_mode: "never",
      });
    } finally {
      if (typeof previousHome === "string") process.env.HOME = previousHome;
      else delete process.env.HOME;
      if (typeof previousCodexHome === "string") process.env.CODEX_HOME = previousCodexHome;
      else delete process.env.CODEX_HOME;
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("does not sync shared MCP registry entries into Claude settings without compat MCP mode", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    const previousHome = process.env.HOME;
    const previousCodexHome = process.env.CODEX_HOME;
    try {
      process.env.HOME = wd;
      delete process.env.CODEX_HOME;

      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await mkdir(join(wd, ".claude"), { recursive: true });
      const existingSettings = JSON.stringify({ uiTheme: "dark" }, null, 2) + "\n";
      await writeFile(join(wd, ".claude", "settings.json"), existingSettings);
      const registryPath = join(wd, "mcp-registry.json");
      await writeFile(
        registryPath,
        JSON.stringify({
          eslint: { command: "npx", args: ["@eslint/mcp@latest"] },
        }),
      );

      await runSetupInTempDir(wd, {
        scope: "user",
        mcpRegistryCandidates: [registryPath],
      });

      assert.equal(
        await readFile(join(wd, ".claude", "settings.json"), "utf-8"),
        existingSettings,
      );
    } finally {
      if (typeof previousHome === "string") process.env.HOME = previousHome;
      else delete process.env.HOME;
      if (typeof previousCodexHome === "string") process.env.CODEX_HOME = previousCodexHome;
      else delete process.env.CODEX_HOME;
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("does not write ~/.claude/settings.json during project-scoped setup", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    const previousHome = process.env.HOME;
    const previousCodexHome = process.env.CODEX_HOME;
    try {
      process.env.HOME = wd;
      delete process.env.CODEX_HOME;

      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      const registryPath = join(wd, "mcp-registry.json");
      await writeFile(
        registryPath,
        JSON.stringify({
          eslint: { command: "npx", args: ["@eslint/mcp@latest"] },
        }),
      );

      await runSetupInTempDir(wd, {
        scope: "project",
        mcpMode: "compat",
        mcpRegistryCandidates: [registryPath],
      });

      assert.equal(existsSync(join(wd, ".claude", "settings.json")), false);
    } finally {
      if (typeof previousHome === "string") process.env.HOME = previousHome;
      else delete process.env.HOME;
      if (typeof previousCodexHome === "string") process.env.CODEX_HOME = previousCodexHome;
      else delete process.env.CODEX_HOME;
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("ignores legacy ~/.omc/mcp-registry.json during setup by default", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-"));
    const previousHome = process.env.HOME;
    const previousCodexHome = process.env.CODEX_HOME;
    try {
      process.env.HOME = wd;
      delete process.env.CODEX_HOME;

      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await mkdir(join(wd, ".omc"), { recursive: true });
      await writeFile(
        join(wd, ".omc", "mcp-registry.json"),
        JSON.stringify({
          legacy_helper: { command: "legacy-helper", args: ["mcp"] },
        }),
      );

      await runSetupInTempDir(wd, { scope: "project" });

      const config = await readFile(join(wd, ".codex", "config.toml"), "utf-8");
      assert.doesNotMatch(config, /^\[mcp_servers\.legacy_helper\]$/m);
      assert.doesNotMatch(config, /Shared MCP Server: legacy_helper/);

      const output = await runSetupWithCapturedLogs(wd, { scope: "project" });
      assert.doesNotMatch(output, /legacy shared MCP registry detected/i);
    } finally {
      if (typeof previousHome === "string") process.env.HOME = previousHome;
      else delete process.env.HOME;
      if (typeof previousCodexHome === "string") process.env.CODEX_HOME = previousCodexHome;
      else delete process.env.CODEX_HOME;
      await rm(wd, { recursive: true, force: true });
    }
  });
  it("omits legacy defaults on fresh setup and removes an exact marked pair on refresh", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-defaults-"));
    try {
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await runSetupInTempDir(wd, { scope: "project" });
      const configPath = join(wd, ".codex", "config.toml");
      const fresh = await readFile(configPath, "utf-8");
      assert.doesNotMatch(fresh, /model_(?:context_window|auto_compact_token_limit)\s*=/);
      assert.doesNotMatch(fresh, /seeded behavioral defaults/);

      await writeFile(
        configPath,
        [
          'model = "gpt-5.6-sol"',
          '# oh-my-codex seeded behavioral defaults (uninstall removes unchanged defaults)',
          "model_context_window = 250000",
          "model_auto_compact_token_limit = 200000",
          "# End oh-my-codex seeded behavioral defaults",
          'approval_policy = "on-failure"',
          "",
        ].join("\n"),
      );
      await runSetupInTempDir(wd, { scope: "project" });
      const refreshed = await readFile(configPath, "utf-8");
      assert.doesNotMatch(refreshed, /seeded behavioral defaults/);
      assert.doesNotMatch(refreshed, /model_(?:context_window|auto_compact_token_limit)\s*=/);
      assert.equal((TOML.parse(refreshed) as { approval_policy?: string }).approval_policy, "on-failure");
      await runSetupInTempDir(wd, { scope: "project" });
      assert.equal(await readFile(configPath, "utf-8"), refreshed);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("removes exact singleton markers only with one explicit opposite root sibling", async () => {
    const start = "# oh-my-codex seeded behavioral defaults (uninstall removes unchanged defaults)";
    const end = "# End oh-my-codex seeded behavioral defaults";
    const cases = [
      {
        baseline: ['# explicit auto sibling', '  model_auto_compact_token_limit   =   777', '[user_table]', 'label = "context-singleton"', ''].join("\n"),
        migrated: ['# explicit auto sibling', '  model_auto_compact_token_limit   =   777', start, 'model_context_window = 250000', end, '[user_table]', 'label = "context-singleton"', ''].join("\n"),
        removed: "model_context_window",
        preserved: "model_auto_compact_token_limit",
        value: 777,
      },
      {
        baseline: ['# explicit multiline context sibling', 'model_context_window = [', '  123456,', ']', '[user_table]', 'label = "auto-singleton"', ''].join("\n"),
        migrated: ['# explicit multiline context sibling', 'model_context_window = [', '  123456,', ']', start, 'model_auto_compact_token_limit = 200000', end, '[user_table]', 'label = "auto-singleton"', ''].join("\n"),
        removed: "model_auto_compact_token_limit",
        preserved: "model_context_window",
        value: [123456],
      },
    ] as const;
    for (const fixture of cases) {
      const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-defaults-"));
      try {
        await mkdir(join(wd, ".omx", "state"), { recursive: true });
        await mkdir(join(wd, ".codex"), { recursive: true });
        const configPath = join(wd, ".codex", "config.toml");

        await writeFile(configPath, fixture.baseline);
        await runSetupInTempDir(wd, { scope: "project" });
        const baseline = await readFile(configPath, "utf-8");

        await writeFile(configPath, fixture.migrated);
        await runSetupInTempDir(wd, { scope: "project" });
        const migrated = await readFile(configPath, "utf-8");
        assert.equal(migrated, baseline);
        const parsed = TOML.parse(migrated) as Record<string, unknown>;
        assert.equal(parsed[fixture.removed], undefined);
        assert.deepEqual(parsed[fixture.preserved], fixture.value);
        assert.match(migrated, /\[user_table\]\nlabel = "/);

        await runSetupInTempDir(wd, { scope: "project" });
        assert.equal(await readFile(configPath, "utf-8"), migrated);
      } finally {
        await rm(wd, { recursive: true, force: true });
      }
    }
  });

  it("preserves unmarked and edited values, and fails closed for ambiguous legacy ownership", async () => {
    const cases = [
      {
        lines: ["model_context_window = 250000", "model_auto_compact_token_limit = 200000", "[user_table]", 'label = "unmarked"'],
        preservedLines: ["model_context_window = 250000", "model_auto_compact_token_limit = 200000", "[user_table]", 'label = "unmarked"'],
        markers: false,
      },
      {
        lines: ['# oh-my-codex seeded behavioral defaults (uninstall removes unchanged defaults)', "model_context_window = 123456", "model_auto_compact_token_limit = 200000", "# End oh-my-codex seeded behavioral defaults", "[user_table]", 'label = "edited"'],
        preservedLines: ["model_context_window = 123456", "model_auto_compact_token_limit = 200000", "[user_table]", 'label = "edited"'],
        markers: false,
      },
      {
        lines: ["model_auto_compact_token_limit = 1", "model_auto_compact_token_limit = 2", '# oh-my-codex seeded behavioral defaults (uninstall removes unchanged defaults)', "model_context_window = 250000", "# End oh-my-codex seeded behavioral defaults", "[user_table]", 'label = "ambiguous"'],
        preservedLines: ["model_auto_compact_token_limit = 1", "model_auto_compact_token_limit = 2", "model_context_window = 250000", "[user_table]", 'label = "ambiguous"'],
        markers: true,
      },
      {
        lines: ["model_context_window = 999", '# oh-my-codex seeded behavioral defaults (uninstall removes unchanged defaults)', "model_context_window = 250000", "model_auto_compact_token_limit = 200000", "# End oh-my-codex seeded behavioral defaults", "[user_table]", 'label = "pair-duplicate-before"'],
        preservedLines: ["model_context_window = 999", "model_context_window = 250000", "model_auto_compact_token_limit = 200000", "[user_table]", 'label = "pair-duplicate-before"'],
        markers: true,
      },
      {
        lines: ['# oh-my-codex seeded behavioral defaults (uninstall removes unchanged defaults)', "model_context_window = 250000", "model_auto_compact_token_limit = 200000", "# End oh-my-codex seeded behavioral defaults", "model_auto_compact_token_limit = 999", "[user_table]", 'label = "pair-duplicate-after"'],
        preservedLines: ["model_context_window = 250000", "model_auto_compact_token_limit = 200000", "model_auto_compact_token_limit = 999", "[user_table]", 'label = "pair-duplicate-after"'],
        markers: true,
      },
      {
        lines: ['# oh-my-codex seeded behavioral defaults (uninstall removes unchanged defaults)', "model_context_window = 250000", "# End oh-my-codex seeded behavioral defaults", "[user_table]", 'label = "after-table"', "model_auto_compact_token_limit = 777"],
        preservedLines: ["model_context_window = 250000", "[user_table]", 'label = "after-table"', "model_auto_compact_token_limit = 777"],
        markers: false,
      },
    ];
    for (const fixture of cases) {
      const wd = await mkdtemp(join(tmpdir(), "omx-setup-refresh-defaults-"));
      try {
        await mkdir(join(wd, ".omx", "state"), { recursive: true });
        await mkdir(join(wd, ".codex"), { recursive: true });
        const configPath = join(wd, ".codex", "config.toml");
        const original = `${fixture.lines.join("\n")}\n`;
        await writeFile(configPath, original);
        if (fixture.markers) {
          await assert.rejects(
            runSetupInTempDir(wd, { scope: "project" }),
            /Refusing to write invalid planned config\.toml/,
          );
          assert.equal(await readFile(configPath, "utf-8"), original);
          assert.equal(existsSync(join(wd, ".codex", "hooks.json")), false);
          continue;
        }
        await runSetupInTempDir(wd, { scope: "project" });
        const refreshed = await readFile(configPath, "utf-8");
        for (const line of fixture.preservedLines) assert.ok(refreshed.includes(line), `missing preserved line: ${line}`);
        assert.doesNotMatch(refreshed, /seeded behavioral defaults/);
      } finally {
        await rm(wd, { recursive: true, force: true });
      }
    }
  });
  it("rejects malformed config.toml and hooks.json bytes before any setup mutation", async () => {
    const fixtures = [
      { name: "config.toml", path: [".codex", "config.toml"] },
      { name: "hooks.json", path: [".codex", "hooks.json"] },
    ] as const;
    for (const fixture of fixtures) {
      const wd = await mkdtemp(join(tmpdir(), "omx-setup-invalid-utf8-"));
      try {
        const artifactPath = join(wd, ...fixture.path);
        const invalidBytes = Buffer.from([0x7b, 0x80, 0x7d, 0x0a]);
        await mkdir(join(wd, ".codex"), { recursive: true });
        await writeFile(artifactPath, invalidBytes);

        await assert.rejects(
          runSetupInTempDir(wd, { scope: "project" }),
          /invalid UTF-8/,
        );

        assert.deepEqual(await readFile(artifactPath), invalidBytes, fixture.name);
        assert.equal(existsSync(join(wd, ".codex", "config.toml")), fixture.name === "config.toml");
        assert.equal(existsSync(join(wd, ".codex", "hooks.json")), fixture.name === "hooks.json");
        assert.equal(existsSync(join(wd, ".omx")), false);
        assert.equal(existsSync(join(wd, "AGENTS.md")), false);
      } finally {
        await rm(wd, { recursive: true, force: true });
      }
    }
  });

  it("repairs repeated hook-trust banners without losing approved foreign trust (#3818)", async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), "omx-setup-hook-trust-markers-")));
    try {
      const codexDir = join(wd, ".codex");
      const hooksPath = join(codexDir, "hooks.json");
      const configPath = join(codexDir, "config.toml");
      await mkdir(codexDir, { recursive: true });

      const hooks = buildManagedCodexHooksConfig(wd, { codexHomeDir: codexDir });
      hooks.hooks.PreToolUse[0]!.hooks.push({
        type: "command",
        command: "echo foreign",
        timeout: 600,
      });
      const hooksContent = JSON.stringify(hooks, null, 2);
      const removalPlan = planManagedCodexHooksRemoval(hooksContent, hooksPath, {
        codexHomeDir: codexDir,
      });
      assert.equal(removalPlan.ok, true);
      if (!removalPlan.ok) return;

      const foreignKey = `${hooksPath}:pre_tool_use:0:1`;
      const foreignHash = removalPlan.coordinateMoves.find(
        (move) => move.oldKey === foreignKey,
      )?.expectedTrustedHash;
      assert.ok(foreignHash, "fixture must include Codex's expected foreign-hook hash");
      const managedTrustState = buildManagedCodexHookTrustState(hooksPath, wd, {
        codexHomeDir: codexDir,
        hooksContent,
      });
      const startMarker = "# OMX-owned Codex hook trust state";
      const endMarker = "# End OMX-owned Codex hook trust state";
      const initialConfig = upsertManagedCodexHookTrustState(
        'model = "gpt-5.6-sol"\n',
        wd,
        hooksPath,
        { codexHomeDir: codexDir, managedTrustState },
      );
      const repeatedBanners = initialConfig.replace(
        startMarker,
        Array.from({ length: 8 }, () => startMarker).join("\n"),
      );
      const configWithForeignTrust = repeatedBanners.replace(
        endMarker,
        [
          `[hooks.state.${JSON.stringify(foreignKey)}]`,
          `trusted_hash = ${JSON.stringify(foreignHash)}`,
          "",
          endMarker,
        ].join("\n"),
      );
      await writeFile(hooksPath, hooksContent);
      await writeFile(configPath, configWithForeignTrust);

      await runSetupInTempDir(wd, { scope: "project" });

      const refreshed = await readFile(configPath, "utf-8");
      const parsed = TOML.parse(refreshed) as {
        hooks?: { state?: Record<string, { trusted_hash?: unknown }> };
      };
      assert.equal(parsed.hooks?.state?.[foreignKey]?.trusted_hash, foreignHash);
      assert.equal(
        (refreshed.match(/^# OMX-owned Codex hook trust state$/gm) ?? []).length,
        1,
      );
      assert.equal(
        (refreshed.match(/^# End OMX-owned Codex hook trust state$/gm) ?? []).length,
        1,
      );

      await runSetupInTempDir(wd, { scope: "project" });
      assert.equal(await readFile(configPath, "utf-8"), refreshed);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });
});
