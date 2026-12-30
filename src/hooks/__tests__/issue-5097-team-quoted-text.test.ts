import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";

import { buildNativePreToolUseOutput } from "../../scripts/codex-native-pre-post.js";

function outsideTmuxPayload(command: string) {
  return {
    tool_name: "Bash",
    tool_input: { command },
    cwd: process.cwd(),
    session_id: "sess-5097",
    source: "native",
  };
}

describe("issue #5097 native advisory ignores quoted and heredoc command text", () => {
  const previousTmux = process.env.TMUX;
  const previousTmuxPane = process.env.TMUX_PANE;

  before(() => {
    delete process.env.TMUX;
    delete process.env.TMUX_PANE;
  });

  after(() => {
    if (previousTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = previousTmux;
    if (previousTmuxPane === undefined) delete process.env.TMUX_PANE;
    else process.env.TMUX_PANE = previousTmuxPane;
  });

  it("does not warn for an OMX Team mention inside a quoted heredoc body", () => {
    const output = buildNativePreToolUseOutput(
      outsideTmuxPayload("cat <<'EOF'\nOMX Team fallback\nEOF"),
    );
    assert.equal(output, null);
  });

  it("does not warn for an OMX Team mention inside a quoted argument", () => {
    const output = buildNativePreToolUseOutput(
      outsideTmuxPayload("printf '%s\\n' 'OMX Team fallback'"),
    );
    assert.equal(output, null);
  });

  it("does not warn for a control heredoc without an OMX Team mention", () => {
    const output = buildNativePreToolUseOutput(
      outsideTmuxPayload("cat <<'EOF'\nFallback tiers\nEOF"),
    );
    assert.equal(output, null);
  });

  it("does not warn when OMX Team is only grep pattern text", () => {
    const output = buildNativePreToolUseOutput(
      outsideTmuxPayload("grep 'omx team' README.md"),
    );
    assert.equal(output, null);
  });

  it("still warns for genuine outside-tmux omx team invocations", () => {
    const commands = [
      "omx team status demo",
      "node omx.js team status demo",
      "./omx team status demo",
      "/opt/omx/bin/omx team status demo",
      "$OMX_HOME/omx team status demo",
      "node /opt/omx/dist/cli/omx.js team status demo",
    ];
    for (const command of commands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.ok(output, command);
      assert.notEqual((output as { decision?: string }).decision, "block", command);
      assert.match(String(output.systemMessage ?? ""), /Capability warning[\s\S]*team.*features require/i, command);
    }
  });

  it("still warns for env-assigned and chained outside-tmux omx team invocations", () => {
    const commands = [
      "FOO=bar omx team status demo",
      "env FOO=bar node omx.js team status demo",
      "exec env -i omx team status demo",
      "echo ready && FOO=bar omx team status demo",
      "echo ready; node omx.js team status demo",
    ];
    for (const command of commands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.ok(output, command);
      assert.match(String(output.systemMessage ?? ""), /Capability warning[\s\S]*team.*features require/i, command);
    }
  });

  it("still warns for line continuations, shell -c wrappers, compound commands, and command wrappers", () => {
    const commands = [
      "cd repo && \\\n  omx team status demo",
      "bash -lc \"omx team status demo\"",
      "sh -c 'cd x && omx team status demo'",
      "if true; then omx team status demo; fi",
      "! omx team status demo",
      "npx omx team status demo",
      "timeout 60 omx team status demo",
      "nohup omx team status demo &",
      "time omx team status demo",
      "sudo -u me omx team status demo",
      "node --no-warnings dist/cli/omx.js team status demo",
      "omx team 1:executor don't",
    ];
    for (const command of commands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.ok(output, command);
      assert.match(String(output.systemMessage ?? ""), /Capability warning[\s\S]*team.*features require/i, command);
    }
  });

  it("does not warn for OMX Team text in plain arguments, commit messages, rg patterns, shell -c echo strings, or comments", () => {
    const commands = [
      "echo omx team",
      "git commit -m \"a; omx team docs\"",
      "rg \"omx team\" docs",
      "bash -lc \"echo 'omx team'\"",
      "# omx team note\nls",
    ];
    for (const command of commands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.equal(output, null, command);
    }
  });

  it("does not warn for an OMX Hud mention inside quoted text or a heredoc body", () => {
    const commands = [
      "cat <<'EOF'\nOMX Hud fallback\nEOF",
      "printf '%s\\n' 'OMX Hud fallback'",
    ];
    for (const command of commands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.equal(output, null, command);
    }
  });

  it("still warns for genuine outside-tmux omx hud invocations", () => {
    const commands = [
      "omx hud --watch",
      "node omx.js hud --watch",
      "FOO=bar omx hud --watch",
      "bash -lc \"omx hud --watch\"",
      "timeout 30 omx hud --watch",
      "omx hud --watch --session don't",
    ];
    for (const command of commands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.ok(output, command);
      assert.match(String(output.systemMessage ?? ""), /Capability warning[\s\S]*HUD runtime/i, command);
    }
  });
});
