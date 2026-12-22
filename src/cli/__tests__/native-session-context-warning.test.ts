import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildManagedCodexHookTrustToml,
  mergeManagedCodexHooksConfig,
} from "../../config/codex-hooks.js";
import {
  materializePackagedOmxPluginCache,
  resolvePackagedOmxMarketplace,
} from "../plugin-marketplace.js";
import { inspectNativeSessionContextHooks } from "../native-session-context-warning.js";

const packageRoot = process.cwd();

async function withCodexHome(
  fn: (codexHomeDir: string, cwd: string) => Promise<void>,
): Promise<void> {
  const wd = await mkdtemp(join(tmpdir(), "omx-native-context-hooks-"));
  try {
    const codexHomeDir = join(wd, "codex-home");
    await mkdir(codexHomeDir, { recursive: true });
    await fn(codexHomeDir, wd);
  } finally {
    await rm(wd, { recursive: true, force: true });
  }
}

async function writeReadyLegacyHooks(codexHomeDir: string): Promise<void> {
  const hooksPath = join(codexHomeDir, "hooks.json");
  const hooksContent = mergeManagedCodexHooksConfig(null, packageRoot, hooksPath);
  await writeFile(hooksPath, hooksContent);
  await writeFile(
    join(codexHomeDir, "config.toml"),
    `${buildManagedCodexHookTrustToml(hooksPath, packageRoot, { hooksContent })}\n`,
  );
}

describe("native SessionStart hook readiness warning", () => {
  it("reports a trusted managed legacy SessionStart hook as ready", async () => {
    await withCodexHome(async (codexHomeDir, cwd) => {
      await writeReadyLegacyHooks(codexHomeDir);
      const inspection = await inspectNativeSessionContextHooks({
        cwd,
        codexHomeDir,
        pkgRoot: packageRoot,
      });
      assert.equal(inspection.ready, true);
      assert.equal(inspection.warning, undefined);
    });
  });

  it("warns clearly when native hooks are missing and does not fall back to model_instructions_file", async () => {
    await withCodexHome(async (codexHomeDir, cwd) => {
      const inspection = await inspectNativeSessionContextHooks({
        cwd,
        codexHomeDir,
        pkgRoot: packageRoot,
      });
      assert.equal(inspection.ready, false);
      assert.equal(inspection.reason, "missing");
      assert.match(inspection.warning ?? "", /native Codex SessionStart hooks are missing/);
      assert.match(inspection.warning ?? "", /will be missing in this session/);
      assert.match(inspection.warning ?? "", /does not inject a -c model_instructions_file fallback/);
      assert.match(inspection.warning ?? "", /Run `omx setup`/);
      assert.doesNotMatch(inspection.warning ?? "", new RegExp(codexHomeDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    });
  });

  it("warns when native hooks are disabled in config.toml", async () => {
    await withCodexHome(async (codexHomeDir, cwd) => {
      await writeReadyLegacyHooks(codexHomeDir);
      const configPath = join(codexHomeDir, "config.toml");
      await writeFile(
        configPath,
        `${await readFile(configPath, "utf-8")}\n[features]\nhooks = false\n`,
      );
      const inspection = await inspectNativeSessionContextHooks({
        cwd,
        codexHomeDir,
        pkgRoot: packageRoot,
      });
      assert.equal(inspection.ready, false);
      assert.equal(inspection.reason, "disabled");
      assert.match(inspection.warning ?? "", /native Codex SessionStart hooks are disabled/);
    });
  });

  it("warns when the managed matcher omits fork or compact sources", async () => {
    await withCodexHome(async (codexHomeDir, cwd) => {
      await writeReadyLegacyHooks(codexHomeDir);
      const hooksPath = join(codexHomeDir, "hooks.json");
      const hooksContent = mergeManagedCodexHooksConfig(null, packageRoot, hooksPath)
        .replace("startup|resume|clear|compact|fork", "startup|resume|clear|compact");
      await writeFile(hooksPath, hooksContent);
      await writeFile(
        join(codexHomeDir, "config.toml"),
        `${buildManagedCodexHookTrustToml(hooksPath, packageRoot, { hooksContent })}\n`,
      );
      const inspection = await inspectNativeSessionContextHooks({
        cwd,
        codexHomeDir,
        pkgRoot: packageRoot,
      });
      assert.equal(inspection.ready, false);
      assert.equal(inspection.reason, "incomplete");
      assert.match(inspection.detail ?? "", /fork/);
      assert.match(inspection.warning ?? "", /native Codex SessionStart hooks are incomplete/);
    });
  });

  it("warns when managed legacy hooks are not trusted in config.toml", async () => {
    await withCodexHome(async (codexHomeDir, cwd) => {
      const hooksPath = join(codexHomeDir, "hooks.json");
      await writeFile(
        hooksPath,
        mergeManagedCodexHooksConfig(null, packageRoot, hooksPath),
      );
      await writeFile(join(codexHomeDir, "config.toml"), "[features]\nhooks = true\n");
      const inspection = await inspectNativeSessionContextHooks({
        cwd,
        codexHomeDir,
        pkgRoot: packageRoot,
      });
      assert.equal(inspection.ready, false);
      assert.equal(inspection.reason, "untrusted");
      assert.match(inspection.detail ?? "", /trusted hashes/);
    });
  });

  it("reports an installed and enabled plugin-scoped hook as ready", async () => {
    await withCodexHome(async (codexHomeDir, cwd) => {
      const packaged = await resolvePackagedOmxMarketplace(packageRoot);
      assert.ok(packaged);
      const materialized = await materializePackagedOmxPluginCache(codexHomeDir, packaged);
      assert.notEqual(materialized.status, "failed");
      await writeFile(
        join(codexHomeDir, "config.toml"),
        [
          "[features]",
          "plugin_hooks = true",
          "",
          "[plugins.\"oh-my-codex@oh-my-codex-local\"]",
          "enabled = true",
          "",
        ].join("\n"),
      );
      const inspection = await inspectNativeSessionContextHooks({
        cwd,
        codexHomeDir,
        pkgRoot: packageRoot,
      });
      assert.equal(inspection.ready, true);
    });
  });

  it("warns when an enabled plugin-scoped hook cache is missing or untrusted", async () => {
    await withCodexHome(async (codexHomeDir, cwd) => {
      await writeFile(
        join(codexHomeDir, "config.toml"),
        [
          "[features]",
          "plugin_hooks = true",
          "",
          "[plugins.\"oh-my-codex@oh-my-codex-local\"]",
          "enabled = true",
          "",
        ].join("\n"),
      );
      const inspection = await inspectNativeSessionContextHooks({
        cwd,
        codexHomeDir,
        pkgRoot: packageRoot,
      });
      assert.equal(inspection.ready, false);
      assert.equal(inspection.reason, "untrusted");
      assert.match(inspection.detail ?? "", /plugin hook cache/);
    });
  });
});
