import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir as osTmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, describe, it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { mcpParityCommand } from "../mcp-parity.js";
import { writeSessionStart } from "../../hooks/session.js";
import { getWikiDir } from "../../wiki/storage.js";

const tmpdir = (): string => realpathSync(osTmpdir());

const originalLog = console.log;

afterEach(() => {
  console.log = originalLog;
  process.exitCode = undefined;
});

function captureLogs(): string[] {
  const logs: string[] = [];
  console.log = (...args: unknown[]) => {
    logs.push(args.map((arg) => String(arg)).join(" "));
  };
  return logs;
}

async function writeOwnerEvidenceTmux(cwd: string, ownerSessionId: string, canonicalSessionId: string): Promise<string> {
  const fakeBinDir = join(cwd, "fake-bin");
  const tmuxPath = join(fakeBinDir, "tmux");
  await mkdir(fakeBinDir, { recursive: true });
  await writeFile(
    tmuxPath,
    `#!/usr/bin/env bash
set -eu
case "\${1:-}" in
display-message) printf '%s\n' "omx-owner-evidence" ;;
show-option|show-options)
case "\${@: -1}" in
@omx_pane_instance_id) printf '%s\n' "${ownerSessionId}" ;;
@omx_instance_id) printf '%s\n' "${canonicalSessionId}" ;;
esac
;;
esac
`,
    "utf-8",
  );
  await chmod(tmuxPath, 0o755);
  return fakeBinDir;
}

describe("mcpParityCommand", () => {
  it("supports state write/read parity via CLI", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-mcp-parity-state-"));
    const logs = captureLogs();

    try {
      await mcpParityCommand("state", [
        "state_write",
        "--input",
        JSON.stringify({ mode: "ralph", active: true, current_phase: "executing", workingDirectory: cwd }),
        "--json",
      ]);
      const writeResult = JSON.parse(logs.pop() || "{}") as { path?: string };
      assert.match(writeResult.path ?? "", /ralph-state\.json$/);

      await mcpParityCommand("state", [
        "state_read",
        "--input",
        JSON.stringify({ mode: "ralph", workingDirectory: cwd }),
        "--json",
      ]);
      const readResult = JSON.parse(logs.pop() || "{}") as { active?: boolean; current_phase?: string };
      assert.equal(readResult.active, true);
      assert.equal(readResult.current_phase, "executing");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("preserves session-scoped state when used as the state fallback path", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-mcp-parity-state-session-"));
    const logs = captureLogs();
    const previousDisable = process.env.OMX_STATE_SERVER_DISABLE_AUTO_START;

    try {
      process.env.OMX_STATE_SERVER_DISABLE_AUTO_START = "1";
      await mcpParityCommand("state", [
        "write",
        "--input",
        JSON.stringify({
          mode: "ralph",
          active: true,
          current_phase: "executing",
          session_id: "session-fallback",
          workingDirectory: cwd,
        }),
        "--json",
      ]);
      const writeResult = JSON.parse(logs.pop() || "{}") as { path?: string };
      assert.equal(
        writeResult.path,
        join(cwd, ".omx", "state", "sessions", "session-fallback", "ralph-state.json"),
      );

      await mcpParityCommand("state", [
        "read",
        "--input",
        JSON.stringify({
          mode: "ralph",
          session_id: "session-fallback",
          workingDirectory: cwd,
        }),
        "--json",
      ]);
      const readResult = JSON.parse(logs.pop() || "{}") as {
        active?: boolean;
        current_phase?: string;
        owner_omx_session_id?: string;
      };
      assert.equal(readResult.active, true);
      assert.equal(readResult.current_phase, "executing");
      assert.equal(readResult.owner_omx_session_id, "session-fallback");
    } finally {
      if (typeof previousDisable === "string") process.env.OMX_STATE_SERVER_DISABLE_AUTO_START = previousDisable;
      else delete process.env.OMX_STATE_SERVER_DISABLE_AUTO_START;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("rejects unmatched implicit owner environment state writes", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-mcp-parity-unmatched-owner-"));
    const logs = captureLogs();
    const previousSessionId = process.env.OMX_SESSION_ID;

    try {
      const stateDir = join(cwd, ".omx", "state");
      await writeSessionStart(cwd, "native-unmatched-id", { nativeSessionId: "native-unmatched-id" });
      process.env.OMX_SESSION_ID = "omx-unmatched-id";

      await mcpParityCommand("state", [
        "write",
        "--input",
        JSON.stringify({
          mode: "ralplan",
          active: true,
          current_phase: "planning",
          workingDirectory: cwd,
        }),
        "--json",
      ]);

      assert.match(
        logs.pop() ?? "",
        /Cannot resolve writable state scope: OMX_SESSION_ID does not match the live session recorded in session\.json\./,
      );
      assert.equal(existsSync(join(stateDir, "sessions", "native-unmatched-id", "ralplan-state.json")), false);
      assert.equal(existsSync(join(stateDir, "sessions", "omx-unmatched-id", "ralplan-state.json")), false);
    } finally {
      if (typeof previousSessionId === "string") process.env.OMX_SESSION_ID = previousSessionId;
      else delete process.env.OMX_SESSION_ID;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("converges owner-present env state writes on the canonical native session", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-mcp-parity-owner-session-"));
    const logs = captureLogs();
    const previousSessionId = process.env.OMX_SESSION_ID;
    const previousTmux = process.env.TMUX;
    const previousTmuxPane = process.env.TMUX_PANE;
    const previousPath = process.env.PATH;

    try {
      const canonicalSessionId = "native-id";
      const ownerSessionId = "omx-owner-id";
      process.env.OMX_SESSION_ID = ownerSessionId;
      const stateDir = join(cwd, ".omx", "state");
      await writeSessionStart(cwd, canonicalSessionId, {
        nativeSessionId: canonicalSessionId,
        ownerOmxSessionId: ownerSessionId,
        ownerAliasVerified: true,
        tmuxSessionName: "omx-owner-evidence",
        tmuxPaneId: "%owner",
      });
      const fakeBinDir = await writeOwnerEvidenceTmux(cwd, ownerSessionId, canonicalSessionId);
      process.env.TMUX = "/tmp/omx-owner";
      process.env.TMUX_PANE = "%owner";
      process.env.PATH = `${fakeBinDir}:${previousPath ?? ""}`;

      await mcpParityCommand("state", [
        "write",
        "--input",
        JSON.stringify({
          mode: "ralplan",
          active: true,
          current_phase: "planning",
          workingDirectory: cwd,
        }),
        "--json",
      ]);

      const writeResult = JSON.parse(logs.pop() || "{}") as { path?: string };
      assert.equal(
        writeResult.path,
        join(stateDir, "sessions", canonicalSessionId, "ralplan-state.json"),
      );
      assert.equal(existsSync(join(stateDir, "sessions", ownerSessionId, "ralplan-state.json")), false);
    } finally {
      if (typeof previousSessionId === "string") process.env.OMX_SESSION_ID = previousSessionId;
      else delete process.env.OMX_SESSION_ID;
      if (typeof previousTmux === "string") process.env.TMUX = previousTmux;
      else delete process.env.TMUX;
      if (typeof previousTmuxPane === "string") process.env.TMUX_PANE = previousTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof previousPath === "string") process.env.PATH = previousPath;
      else delete process.env.PATH;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("matches state tool outcome-clearing semantics on fallback writes", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-mcp-parity-state-outcome-"));
    const logs = captureLogs();

    try {
      await mcpParityCommand("state", [
        "write",
        "--input",
        JSON.stringify({
          mode: "deep-interview",
          active: false,
          lifecycle_outcome: "finished",
          workingDirectory: cwd,
        }),
        "--json",
      ]);
      logs.pop();

      await mcpParityCommand("state", [
        "write",
        "--input",
        JSON.stringify({
          mode: "deep-interview",
          active: true,
          current_phase: "intent",
          workingDirectory: cwd,
        }),
        "--json",
      ]);
      logs.pop();

      await mcpParityCommand("state", [
        "read",
        "--input",
        JSON.stringify({ mode: "deep-interview", workingDirectory: cwd }),
        "--json",
      ]);
      const readResult = JSON.parse(logs.pop() || "{}") as {
        active?: boolean;
        lifecycle_outcome?: string;
        run_outcome?: string;
      };
      assert.equal(readResult.active, true);
      assert.equal(readResult.lifecycle_outcome, undefined);
      assert.equal(readResult.run_outcome, "continue");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("supports notepad and project-memory parity via CLI", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-mcp-parity-memory-"));
    const logs = captureLogs();

    try {
      await mcpParityCommand("notepad", [
        "notepad_write_working",
        "--input",
        JSON.stringify({ content: "Investigating MCP transport death", workingDirectory: cwd }),
        "--json",
      ]);
      const notepadWrite = JSON.parse(logs.pop() || "{}") as { success?: boolean };
      assert.equal(notepadWrite.success, true);

      await mcpParityCommand("notepad", [
        "notepad_read",
        "--input",
        JSON.stringify({ workingDirectory: cwd }),
        "--json",
      ]);
      const notepadRead = JSON.parse(logs.pop() || "{}") as { content?: string };
      assert.match(notepadRead.content ?? "", /Investigating MCP transport death/);

      await mcpParityCommand("project-memory", [
        "project_memory_add_note",
        "--input",
        JSON.stringify({ category: "architecture", content: "CLI parity exists for transport fallback", workingDirectory: cwd }),
        "--json",
      ]);
      const addNote = JSON.parse(logs.pop() || "{}") as { success?: boolean; noteCount?: number };
      assert.equal(addNote.success, true);
      assert.equal(addNote.noteCount, 1);

      await mcpParityCommand("project-memory", [
        "project_memory_read",
        "--input",
        JSON.stringify({ workingDirectory: cwd }),
        "--json",
      ]);
      const memoryRead = JSON.parse(logs.pop() || "{}") as { notes?: Array<{ content?: string }> };
      assert.equal(memoryRead.notes?.length, 1);
      assert.equal(memoryRead.notes?.[0]?.content, "CLI parity exists for transport fallback");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("supports trace summary parity via CLI", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-mcp-parity-trace-"));
    const logs = captureLogs();

    try {
      const logsDir = join(cwd, ".omx", "logs");
      await mkdir(logsDir, { recursive: true });
      await writeFile(
        join(logsDir, "turns-2026-04-08.jsonl"),
        `${JSON.stringify({ timestamp: "2026-04-08T13:00:00.000Z", type: "assistant" })}\n`,
      );

      await mcpParityCommand("trace", [
        "trace_summary",
        "--input",
        JSON.stringify({ workingDirectory: cwd }),
        "--json",
      ]);
      const summary = JSON.parse(logs.pop() || "{}") as {
        turns?: { total?: number; byType?: Record<string, number> };
      };
      assert.equal(summary.turns?.total, 1);
      assert.equal(summary.turns?.byType?.assistant, 1);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("supports wiki parity via CLI", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-mcp-parity-wiki-"));
    const logs = captureLogs();

    try {
      await mcpParityCommand("wiki", [
        "wiki_add",
        "--input",
        JSON.stringify({
          title: "Runtime Notes",
          content: "SessionStart uses native hooks.",
          tags: ["runtime", "hooks"],
          category: "architecture",
          workingDirectory: cwd,
        }),
        "--json",
      ]);
      const addResult = JSON.parse(logs.pop() || "{}") as { totalAffected?: number };
      assert.equal(addResult.totalAffected, 1);

      await mcpParityCommand("wiki", [
        "wiki_query",
        "--input",
        JSON.stringify({ query: "sessionstart", workingDirectory: cwd }),
        "--json",
      ]);
      const queryResult = JSON.parse(logs.pop() || "[]") as Array<{ page?: { filename?: string } }>;
      assert.equal(queryResult[0]?.page?.filename, "runtime-notes.md");
      const wikiLog = await readFile(join(getWikiDir(cwd), "log.md"), "utf8");
      assert.match(wikiLog, /Query "sessionstart"/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe("code-intel CLI diagnostics", { skip: process.platform === "win32" }, () => {
  async function runDiagnostics(t: TestContext, npxScript: string) {
    const cwd = await mkdtemp(join(tmpdir(), "omx-code-intel-cli-"));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    await writeFile(join(cwd, "tsconfig.json"), '{"extends":"./missing-base.json","compilerOptions":{"types":[]}}');
    await writeFile(join(cwd, "index.ts"), "export const value = 1;\n");
    await writeFile(join(cwd, "npx"), npxScript, { mode: 0o755 });

    const omx = fileURLToPath(new URL("../omx.js", import.meta.url));
    const result = spawnSync(process.execPath, [
      omx, "code-intel", "lsp_diagnostics_directory", "--input", JSON.stringify({ directory: cwd }), "--json",
    ], {
      cwd,
      env: { ...process.env, PATH: [cwd, dirname(process.execPath), process.env.PATH].join(delimiter) },
      encoding: "utf8",
      timeout: 15_000,
    });
    assert.ifError(result.error);
    return result;
  }

  it("reports global compiler errors in JSON with exit code 0", async (t) => {
    const tsc = fileURLToPath(new URL("../../../node_modules/typescript/bin/tsc", import.meta.url));
    const result = await runDiagnostics(t, `#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const compiler = spawnSync(process.execPath, [${JSON.stringify(tsc)}, ...process.argv.slice(3)], { stdio: "inherit" });
if (compiler.error) throw compiler.error;
process.exitCode = compiler.status ?? 1;
`);

    assert.equal(result.status, 0, result.stderr || result.stdout);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.totalErrors, 1);
    assert.equal(payload.totalWarnings, 0);
    assert.equal(payload.fileCount, 0);
    assert.deepEqual(payload.diagnosticsByFile, {});
    const [{ message, ...diagnostic }] = payload.globalDiagnostics;
    assert.deepEqual(diagnostic, { severity: "error", code: "TS5083" });
    assert.match(message, /Cannot read file .*missing-base\.json/);
  });

  it("reports a backend error in JSON with exit code 1", async (t) => {
    const result = await runDiagnostics(t, "#!/bin/sh\nprintf '%s\\n' 'fixture backend unavailable' >&2\nexit 42\n");

    assert.equal(result.status, 1, result.stderr || result.stdout);
    const payload = JSON.parse(result.stdout);
    assert.match(payload.error, /TypeScript diagnostics backend exited with code 42: fixture backend unavailable/);
    assert.equal("totalErrors" in payload, false);
  });
});
