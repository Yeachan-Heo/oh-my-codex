import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { describe, it } from "node:test";
import {
  RUNTIME_CODEX_HOME_DIR_NAMES,
  runtimeCodexHomeSocketPath,
  selectRuntimeCodexHomePath,
  WINDOWS_UNIX_SOCKET_PATH_LIMIT_BYTES,
} from "../../utils/paths.js";
import {
  buildManagedCodexHooksConfig,
  dedupeCodexHookConfigPaths,
  getRuntimeCodexHomeMirrorLayout,
  isRuntimeCodexHomeMirrorPath,
} from "../../config/codex-hooks.js";
import { discoverProjectRuntimeCodexHomes } from "../project-runtime-codex-homes.js";
import { prepareRuntimeCodexHomeForProjectLaunch, runtimeCodexHomePath } from "../index.js";

function cwdForPrimarySocketBytes(targetBytes: number, sessionId: string): string {
  const suffixLength = Buffer.byteLength(
    runtimeCodexHomeSocketPath(join(".omx", "runtime", "codex-home", sessionId)),
    "utf8",
  );
  const cwdLength = targetBytes - suffixLength - 1;
  assert.ok(cwdLength >= 1, `target ${targetBytes} is too small for suffix ${suffixLength}`);
  return `/${"a".repeat(cwdLength - 1)}`;
}

async function withCleanOmxRootEnv<T>(run: () => Promise<T>): Promise<T> {
  const previous = {
    OMX_ROOT: process.env.OMX_ROOT,
    OMX_STATE_ROOT: process.env.OMX_STATE_ROOT,
    OMX_RUNS_DIR: process.env.OMX_RUNS_DIR,
  };
  delete process.env.OMX_ROOT;
  delete process.env.OMX_STATE_ROOT;
  delete process.env.OMX_RUNS_DIR;
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (typeof value === "string") process.env[key] = value;
      else delete process.env[key];
    }
  }
}

function withPlatform<T>(platform: NodeJS.Platform, run: () => T): T {
  const descriptor = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: platform, configurable: true });
  try {
    return run();
  } finally {
    if (descriptor) Object.defineProperty(process, "platform", descriptor);
  }
}

describe("runtime codex-home path selection", () => {
  it("keeps the legacy layout off Windows even when the socket path is long", () => {
    const sessionId = "omx-1730000000000-abc123";
    const cwd = cwdForPrimarySocketBytes(200, sessionId);
    assert.equal(
      selectRuntimeCodexHomePath(cwd, sessionId, { platform: "linux" }),
      join(cwd, ".omx", "runtime", "codex-home", sessionId),
    );
  });

  it("uses the legacy layout on Windows when the full socket path fits", () => {
    const sessionId = "omx-1730000000000-abc123";
    const cwd = cwdForPrimarySocketBytes(WINDOWS_UNIX_SOCKET_PATH_LIMIT_BYTES - 1, sessionId);
    assert.equal(
      selectRuntimeCodexHomePath(cwd, sessionId, { platform: "win32" }),
      join(cwd, ".omx", "runtime", "codex-home", sessionId),
    );
  });

  it("uses the compact ch layout on Windows when codex-home would exceed SUN_LEN", () => {
    const sessionId = "omx-1730000000000-abc123";
    const cwd = cwdForPrimarySocketBytes(WINDOWS_UNIX_SOCKET_PATH_LIMIT_BYTES, sessionId);
    const selected = selectRuntimeCodexHomePath(cwd, sessionId, { platform: "win32" });
    assert.equal(selected, join(cwd, ".omx", "runtime", "ch", sessionId));
    assert.ok(Buffer.byteLength(runtimeCodexHomeSocketPath(selected), "utf8") < WINDOWS_UNIX_SOCKET_PATH_LIMIT_BYTES);
  });

  it("counts UTF-8 bytes rather than UTF-16 code units", () => {
    const sessionId = "omx-1";
    const asciiCwd = cwdForPrimarySocketBytes(WINDOWS_UNIX_SOCKET_PATH_LIMIT_BYTES, sessionId);
    const neededCwdBytes = Buffer.byteLength(asciiCwd, "utf8");
    const unicodeCwd = `/${"é".repeat(Math.ceil((neededCwdBytes - 1) / 2))}`;
    assert.ok(unicodeCwd.length < asciiCwd.length);
    assert.ok(Buffer.byteLength(unicodeCwd, "utf8") >= neededCwdBytes);
    assert.equal(
      selectRuntimeCodexHomePath(unicodeCwd, sessionId, { platform: "win32" }),
      join(unicodeCwd, ".omx", "runtime", "ch", sessionId),
    );
  });

  it("uses a short isolated fallback under tmpdir when both project layouts exceed SUN_LEN", () => {
    const sessionId = "omx-1730000000000-abc123";
    const cwd = cwdForPrimarySocketBytes(WINDOWS_UNIX_SOCKET_PATH_LIMIT_BYTES + 8, sessionId);
    const selected = selectRuntimeCodexHomePath(cwd, sessionId, { platform: "win32" });
    assert.equal(dirname(selected), tmpdir());
    assert.match(basename(selected), /^omx-rh-[0-9a-f]{8,16}$/);
    assert.ok(basename(selected).length <= "omx-rh-".length + 16);
    assert.ok(Buffer.byteLength(runtimeCodexHomeSocketPath(selected), "utf8") < WINDOWS_UNIX_SOCKET_PATH_LIMIT_BYTES);
    assert.equal(selectRuntimeCodexHomePath(cwd, sessionId, { platform: "win32" }), selected);
    assert.notEqual(
      selectRuntimeCodexHomePath(cwd, "omx-other-session", { platform: "win32" }),
      selected,
    );
    assert.notEqual(
      selectRuntimeCodexHomePath(
        cwdForPrimarySocketBytes(WINDOWS_UNIX_SOCKET_PATH_LIMIT_BYTES + 9, sessionId),
        sessionId,
        { platform: "win32" },
      ),
      selected,
    );
  });

  it("throws an actionable diagnostic when even fallback layouts exceed SUN_LEN", () => {
    const sessionId = "omx-1";
    const cwd = cwdForPrimarySocketBytes(WINDOWS_UNIX_SOCKET_PATH_LIMIT_BYTES + 8, sessionId);
    assert.throws(
      () => selectRuntimeCodexHomePath(cwd, sessionId, { platform: "win32", socketPathLimitBytes: 16 }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /SUN_LEN limit/);
        assert.match(error.message, /\.omx.*runtime.*ch/);
        assert.match(error.message, /omx-rh-/);
        assert.match(error.message, /OMX_ROOT/);
        return true;
      },
    );
  });

  it("routes runtimeCodexHomePath through the platform-aware selection", async () => {
    await withCleanOmxRootEnv(async () => {
      const sessionId = "omx-1730000000000-abc123";
      const cwd = cwdForPrimarySocketBytes(WINDOWS_UNIX_SOCKET_PATH_LIMIT_BYTES, sessionId);
      const selected = withPlatform("win32", () => runtimeCodexHomePath(cwd, sessionId));
      assert.equal(selected, join(cwd, ".omx", "runtime", "ch", sessionId));
    });
  });

  it("routes runtimeCodexHomePath to the tmpdir fallback on Windows when both layouts exceed SUN_LEN", async () => {
    await withCleanOmxRootEnv(async () => {
      const sessionId = "omx-1730000000000-abc123";
      const cwd = cwdForPrimarySocketBytes(WINDOWS_UNIX_SOCKET_PATH_LIMIT_BYTES + 8, sessionId);
      const selected = withPlatform("win32", () => runtimeCodexHomePath(cwd, sessionId));
      assert.equal(dirname(selected), tmpdir());
      assert.equal(selected, selectRuntimeCodexHomePath(cwd, sessionId, { platform: "win32" }));
    });
  });

  it("materializes project history into the tmpdir fallback under Windows SUN_LEN pressure", async () => {
    await withCleanOmxRootEnv(async () => {
      const fixture = await mkdtemp(join(tmpdir(), "omx-fallback-history-"));
      const descriptor = Object.getOwnPropertyDescriptor(process, "platform");
      Object.defineProperty(process, "platform", { value: "win32", configurable: true });
      let runtimeHome: string | undefined;
      try {
        const sourceCodexHome = join(fixture, "source-codex-home");
        await mkdir(join(sourceCodexHome, "sessions"), { recursive: true });
        await writeFile(join(sourceCodexHome, "sessions", "rollout.jsonl"), "fallback-session\n");
        const longCwd = cwdForPrimarySocketBytes(WINDOWS_UNIX_SOCKET_PATH_LIMIT_BYTES + 8, "omx-fallback");
        runtimeHome = await prepareRuntimeCodexHomeForProjectLaunch(
          longCwd,
          "omx-fallback",
          sourceCodexHome,
          { includeHistoryArtifacts: true },
        );
        assert.equal(dirname(runtimeHome), tmpdir());
        assert.equal(await readFile(join(runtimeHome, "sessions", "rollout.jsonl"), "utf-8"), "fallback-session\n");
      } finally {
        if (descriptor) Object.defineProperty(process, "platform", descriptor);
        if (runtimeHome) await rm(runtimeHome, { recursive: true, force: true });
        await rm(fixture, { recursive: true, force: true });
      }
    });
  });
});

describe("runtime codex-home discovery", () => {
  it("discovers both legacy and compact project and madmax runtime homes", async () => {
    await withCleanOmxRootEnv(async () => {
      const root = await mkdtemp(join(tmpdir(), "omx-runtime-home-discovery-"));
      try {
        const project = join(root, "project");
        const runsRoot = join(root, "runs");
        process.env.OMX_RUNS_DIR = runsRoot;

        const projectHomes = RUNTIME_CODEX_HOME_DIR_NAMES.map((layout) =>
          join(project, ".omx", "runtime", layout, `omx-project-${layout}`),
        );
        for (const home of projectHomes) {
          await mkdir(join(home, "sessions", "2026"), { recursive: true });
        }

        const runDir = join(runsRoot, "run-1");
        await mkdir(runDir, { recursive: true });
        await writeFile(
          join(runDir, ".omxbox-run.json"),
          JSON.stringify({ source_cwd: project, run_dir: runDir }),
        );
        const madmaxHomes = RUNTIME_CODEX_HOME_DIR_NAMES.map((layout) =>
          join(runDir, ".omx", "runtime", layout, `omx-madmax-${layout}`),
        );
        for (const home of madmaxHomes) {
          await mkdir(join(home, "sessions", "2026"), { recursive: true });
        }

        const discovered = await discoverProjectRuntimeCodexHomes(project);
        const paths = discovered.map((home) => home.path);
        for (const home of [...projectHomes, ...madmaxHomes]) {
          assert.ok(paths.includes(home), `expected discovery to include ${home}`);
        }
        for (const home of projectHomes) {
          assert.equal(discovered.find((entry) => entry.path === home)?.source, "project");
        }
        for (const home of madmaxHomes) {
          assert.equal(discovered.find((entry) => entry.path === home)?.source, "madmax-run");
        }
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });
  });
});

describe("runtime codex-home hook mirror detection", () => {
  it("recognizes hooks.json mirrors in both legacy and compact layouts", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-runtime-mirror-layouts-"));
    try {
      const canonicalPath = join(cwd, ".codex", "hooks.json");
      await mkdir(join(cwd, ".codex"), { recursive: true });
      await writeFile(canonicalPath, JSON.stringify(buildManagedCodexHooksConfig("/repo")));

      const mirrors = RUNTIME_CODEX_HOME_DIR_NAMES.map((layout) =>
        join(cwd, ".omx", "runtime", layout, "omx-session", "hooks.json"),
      );
      for (const [index, mirrorPath] of mirrors.entries()) {
        await mkdir(join(mirrorPath, ".."), { recursive: true });
        await symlink(canonicalPath, mirrorPath);
        assert.equal(getRuntimeCodexHomeMirrorLayout(mirrorPath, cwd), RUNTIME_CODEX_HOME_DIR_NAMES[index]);
        assert.equal(isRuntimeCodexHomeMirrorPath(mirrorPath, cwd), true);
      }

      const result = await dedupeCodexHookConfigPaths([canonicalPath, ...mirrors], cwd);
      assert.deepEqual(result.paths.map((entry) => entry.path), [canonicalPath]);
      assert.deepEqual(
        result.skipped.map((entry) => entry.reason),
        ["runtime_codex_home_mirror", "runtime_codex_home_mirror"],
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
