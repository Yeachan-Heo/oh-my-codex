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

  it("still warns for omx team invocations after quoted heredoc-like text, here-strings, arithmetic, and redirections", () => {
    const commands = [
      "printf '%s\\n' '<<EOF'\nomx team status demo",
      'echo "<<EOF"\nomx team status demo',
      "# see <<EOF\nomx team status demo",
      "# don't forget the session\nomx team status demo",
      "cd repo # it's here\nomx team status demo",
      "cat <<<EOF\nomx team status demo",
      "echo $((1<<2))\nomx team status demo",
      "omx >/tmp/team.log team status demo",
      ">/tmp/team.log omx team status demo",
      "> /tmp/team.log omx team status demo",
      "2>&1 omx team status demo",
      "2>/dev/null omx team status demo",
      "&>/tmp/a omx team status demo",
      "</dev/null omx team status demo",
      "omx team status demo > /tmp/team.log 2>&1",
      "node >/tmp/a dist/cli/omx.js team status demo",
    ];
    for (const command of commands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.ok(output, command);
      assert.match(String(output.systemMessage ?? ""), /Capability warning[\s\S]*team.*features require/i, command);
    }
  });

  it("still warns for omx team invocations after double-quoted command substitutions and shell edge syntax", () => {
    const commands = [
      "((1<<2))\nomx team status demo",
      "x=$((1<<2)) omx team status demo",
      "cat <<EOF && omx team status demo\nhi\nEOF",
      "((omx team status demo); echo hi)",
      'echo "$(omx team status demo)"',
      'bash -c "omx team status demo" >/tmp/a',
      "echo a#b; omx team status demo",
      "echo it\\'s; omx team status demo",
      "diff <(omx team status demo) b",
      "omx \\\n team status demo",
      ">/tmp/a \\\nomx team status demo",
      "cat <<EOF\r\nhi\r\nEOF\r\nomx team status demo",
    ];
    for (const command of commands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.ok(output, command);
      assert.match(String(output.systemMessage ?? ""), /Capability warning[\s\S]*team.*features require/i, command);
    }
  });

  it("does not warn for omx team inside multi-heredoc bodies, heredoc redirections, redirect targets, or quoted redirections", () => {
    const commands = [
      "cat > a.md <<'EOF'\nomx team x\nEOF",
      "cat <<'EOF' > a.md\nomx team x\nEOF",
      "cat <<A <<B\nomx team x\nA\nomx team y\nB",
      "cat <<-'EOF'\n\tomx team x\n\tEOF",
      "echo hi > omx team",
      "echo '> omx team'",
      `git commit -m "$(cat <<'EOF'\nfix\n\nomx team docs\nEOF\n)"`,
      `git commit -m "$(cat <<'EOF'\nfix "quoted"\nomx team docs\nEOF\n)"`,
      `gh pr create --body "$(cat <<'EOF'\nit's\nomx hud docs\nEOF\n)"`,
      "x=$(cat <<EOF\nomx team docs\nEOF\n)",
      "cat <<EOF # note\nomx team docs\nEOF",
      'cat <<"E F"\nomx team docs\nE F',
    ];
    for (const command of commands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.equal(output, null, command);
    }
  });

  it("still warns for a real omx team command after a nested heredoc command substitution", () => {
    const commands = [
      `git commit -m "$(cat <<'EOF'\nfix\nomx team docs\nEOF\n)"; omx team status demo`,
      `echo "$(cat <<'EOF'\nfix\nEOF\n)" && omx team status demo`,
    ];
    for (const command of commands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.ok(output, command);
      assert.match(String(output.systemMessage ?? ""), /Capability warning[\s\S]*team.*features require/i, command);
    }
  });

  it("applies heredoc and redirection handling to the omx hud detector", () => {
    const commands = [
      "printf '%s\\n' '<<EOF'\nomx hud --watch",
      "# see <<EOF\nomx hud --watch",
      "# don't forget the session\nomx hud --watch",
      "cat <<<EOF\nomx hud --watch",
      "echo $((1<<2))\nomx hud --watch",
      "omx >/tmp/hud.log hud --watch",
      "2>&1 omx hud --watch",
      "&>/tmp/a omx hud --watch",
      "node >/tmp/a dist/cli/omx.js hud --watch",
    ];
    for (const command of commands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.ok(output, command);
      assert.match(String(output.systemMessage ?? ""), /Capability warning[\s\S]*HUD runtime/i, command);
    }

    const textCommands = [
      "cat <<A <<B\nomx hud x\nA\nomx hud y\nB",
      "cat <<-'EOF'\n\tomx hud x\n\tEOF",
      "echo hi > omx hud",
      "echo '> omx hud --watch'",
    ];
    for (const command of textCommands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.equal(output, null, command);
    }
  });

  it("still warns for executable substitutions inside redirection targets", () => {
    const teamCommands = [
      "cat <<<\"$(omx team status demo)\"",
      "cat >\"$(omx team status demo)\"",
      "cat > $(omx team status demo)",
      "cat <<<\"`omx team status demo`\"",
      "cat > `omx team status demo`",
      "cat > \"`omx team status demo`\"",
      "cat < <(omx team status demo)",
      "cat > >(omx team status demo)",
      "cat > $((1 + $(omx team status demo)))",
      "cat > \"${x:-$(omx team status demo)}\"",
    ];
    for (const command of teamCommands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.ok(output, command);
      assert.match(String(output.systemMessage ?? ""), /Capability warning[\s\S]*team.*features require/i, command);
    }

    const hudCommands = [
      "cat <<<\"$(omx hud --watch)\"",
      "cat >\"$(omx hud --watch)\"",
      "cat > `omx hud --watch`",
      "cat < <(omx hud --watch)",
      "cat > >(omx hud --watch)",
    ];
    for (const command of hudCommands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.ok(output, command);
      assert.match(String(output.systemMessage ?? ""), /Capability warning[\s\S]*HUD runtime/i, command);
    }
  });

  it("still does not warn for literal redirection targets", () => {
    const commands = [
      "cat <<<\"omx team docs\"",
      "cat <<<'$(omx team status demo)'",
      "echo x > \"omx team\"",
      "cat <<<\"\\$(omx team status demo)\"",
      "cat <<<\"$(echo 'omx team docs')\"",
      "cat >\"$(echo 'omx team docs')\"",
      "cat < <(echo 'omx team docs')",
      "cat > $((1 << 2))",
    ];
    for (const command of commands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.equal(output, null, command);
    }
  });

  it("still warns for command and exec wrappers with options before an omx invocation", () => {
    const teamCommands = [
      "command -- omx team status demo",
      "command -p omx team status demo",
      "exec -c omx team status demo",
      "exec -a name omx team status demo",
      "exec -cl omx team status demo",
    ];
    for (const command of teamCommands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.ok(output, command);
      assert.match(String(output.systemMessage ?? ""), /Capability warning[\s\S]*team.*features require/i, command);
    }

    const output = buildNativePreToolUseOutput(outsideTmuxPayload("exec -l omx hud --watch"));
    assert.ok(output, "exec -l omx hud --watch");
    assert.match(String(output.systemMessage ?? ""), /Capability warning[\s\S]*HUD runtime/i, "exec -l omx hud --watch");
  });

  it("does not warn for command -v/-V name lookups", () => {
    const commands = [
      "command -v omx team",
      "command -V omx team",
      "command -pv omx team",
    ];
    for (const command of commands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.equal(output, null, command);
    }
  });

  it("warns for npx -c/--call command strings and package-prefixed invocations", () => {
    const teamCommands = [
      "npx -c 'omx team status demo'",
      "npx -y -c 'omx team status demo'",
      "npx -p oh-my-codex omx team status demo",
    ];
    for (const command of teamCommands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.ok(output, command);
      assert.match(String(output.systemMessage ?? ""), /Capability warning[\s\S]*team.*features require/i, command);
    }

    const hudCommands = [
      "npx --call 'omx hud --watch'",
      "npx --call=\"omx hud --watch\"",
    ];
    for (const command of hudCommands) {
      const output = buildNativePreToolUseOutput(outsideTmuxPayload(command));
      assert.ok(output, command);
      assert.match(String(output.systemMessage ?? ""), /Capability warning[\s\S]*HUD runtime/i, command);
    }
  });

  it("does not warn for quoted text inside npx -c command strings", () => {
    const output = buildNativePreToolUseOutput(
      outsideTmuxPayload("npx -c 'echo \"omx team docs\"'"),
    );
    assert.equal(output, null);
  });
});
