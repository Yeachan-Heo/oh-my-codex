import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import {
  allocateIsolatedStateRoot,
  getStateIsolationConfigCandidatePaths,
  resolveStateIsolationConfig,
} from "../state-isolation.js";

async function withTempDirs(run: (cwd: string, homeDir: string) => Promise<void>): Promise<void> {
  const cwd = await mkdtemp(join(tmpdir(), "omx-state-isolation-config-"));
  const homeDir = await mkdtemp(join(tmpdir(), "omx-state-isolation-home-"));
  try {
    await run(cwd, homeDir);
  } finally {
    await rm(cwd, { recursive: true, force: true });
    await rm(homeDir, { recursive: true, force: true });
  }
}

describe("state isolation config", () => {
  it("stays disabled when no config files are present", async () => {
    await withTempDirs(async (cwd, homeDir) => {
      assert.equal(resolveStateIsolationConfig({ cwd, homeDir }), null);
    });
  });

  it("prefers project config over root omx.toml and user config", async () => {
    await withTempDirs(async (cwd, homeDir) => {
      await mkdir(join(cwd, ".omx"), { recursive: true });
      await mkdir(join(homeDir, ".omx"), { recursive: true });
      await writeFile(join(homeDir, ".omx", "config.toml"), '[omx.stateIsolation]\nparent = "/user/parent"\n');
      await writeFile(join(cwd, "omx.toml"), '[omx.stateIsolation]\nparent = "/root-parent"\n');
      await writeFile(join(cwd, ".omx", "config.toml"), '[omx.stateIsolation]\nparent = "/project-parent"\n');

      const config = resolveStateIsolationConfig({ cwd, homeDir });

      assert.deepEqual(config, {
        parent: "/project-parent",
        sourcePath: join(cwd, ".omx", "config.toml"),
      });
      assert.equal(getStateIsolationConfigCandidatePaths({ cwd, homeDir })[0]?.path, join(cwd, ".omx", "config.toml"));
    });
  });

  it("reads user config even when a nearer config file has no stateIsolation table", async () => {
    await withTempDirs(async (cwd, homeDir) => {
      await mkdir(join(cwd, ".omx"), { recursive: true });
      await mkdir(join(homeDir, ".omx"), { recursive: true });
      await writeFile(join(cwd, ".omx", "config.toml"), "[omx.auth]\nrotation = \"priority\"\n");
      await writeFile(join(homeDir, ".omx", "config.toml"), '[omx.stateIsolation]\nparent = "~/.omx/instances"\n');

      const config = resolveStateIsolationConfig({ cwd, homeDir });

      assert.deepEqual(config, {
        parent: join(homeDir, ".omx", "instances"),
        sourcePath: join(homeDir, ".omx", "config.toml"),
      });
      assert.equal(isAbsolute(config!.parent), true);
    });
  });

  it("resolves a relative parent against the launch directory", async () => {
    await withTempDirs(async (cwd, homeDir) => {
      await mkdir(join(homeDir, ".omx"), { recursive: true });
      await writeFile(join(homeDir, ".omx", "config.toml"), '[omx.stateIsolation]\nparent = "instances"\n');

      const config = resolveStateIsolationConfig({ cwd, homeDir });

      assert.equal(config?.parent, join(cwd, "instances"));
    });
  });

  it("fails closed for malformed or invalid stateIsolation tables", async () => {
    await withTempDirs(async (cwd, homeDir) => {
      await mkdir(join(homeDir, ".omx"), { recursive: true });
      await writeFile(join(homeDir, ".omx", "config.toml"), "[omx.stateIsolation]\nparent = \"\"\n");

      const originalWarn = console.warn;
      const warnings: string[] = [];
      console.warn = (...args: unknown[]) => {
        warnings.push(args.map(String).join(" "));
      };
      try {
        assert.equal(resolveStateIsolationConfig({ cwd, homeDir }), null);
        assert.equal(warnings.length, 1);
        assert.match(warnings[0]!, /stateIsolation\.parent/);
      } finally {
        console.warn = originalWarn;
      }
    });

    await withTempDirs(async (cwd, homeDir) => {
      await mkdir(join(homeDir, ".omx"), { recursive: true });
      await writeFile(join(cwd, "omx.toml"), "[omx.stateIsolation\nparent = 1\n");
      await writeFile(join(homeDir, ".omx", "config.toml"), '[omx.stateIsolation]\nparent = "/lower"\n');

      const originalWarn = console.warn;
      console.warn = () => {};
      try {
        assert.equal(resolveStateIsolationConfig({ cwd, homeDir }), null);
      } finally {
        console.warn = originalWarn;
      }
    });
  });

  it("allocates a unique existing child directory under a missing parent", async () => {
    await withTempDirs(async (cwd) => {
      const parent = join(cwd, "instances");
      const first = allocateIsolatedStateRoot(parent);
      const second = allocateIsolatedStateRoot(parent);

      assert.notEqual(first, second);
      assert.equal(existsSync(parent), true);
      assert.equal(statSync(first).isDirectory(), true);
      assert.equal(statSync(second).isDirectory(), true);
    });
  });
});
