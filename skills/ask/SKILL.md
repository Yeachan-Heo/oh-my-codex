---
name: ask
description: Ask a local external advisor CLI (Claude, Gemini, or Throng) and capture a reusable artifact
---

# Ask (Local Advisor CLI)

Use a locally installed external advisor CLI for focused questions, reviews, brainstorming, or second opinions. This skill replaces the separate `ask-claude` and `ask-gemini` skills.

## Usage

```bash
$ask claude <question or task>
$ask gemini <question or task>
$ask throng <question or task>
omx ask claude "<question or task>"
omx ask gemini "<question or task>"
omx ask throng "<question or task>"
omx ask throng --via-mise "<question or task>"
```

## Backend selection

- Use `claude` when the user asks for Claude, Anthropic, or the previous `$ask-claude` behavior.
- Use `gemini` when the user asks for Gemini or the previous `$ask-gemini` behavior.
- Use `throng` when the user asks for Throng. Throng runs in plan mode and receives the prompt on stdin.
- If no backend is specified, choose the installed backend that best matches the user request; if none is clearly available, explain that a local CLI is required.

## Local CLI commands

Claude:

```bash
omx ask claude "{{ARGUMENTS}}"
claude -p "{{ARGUMENTS}}"
```

Gemini:

```bash
omx ask gemini "{{ARGUMENTS}}"
gemini -p "{{ARGUMENTS}}"
```

Throng:

```bash
omx ask throng "{{ARGUMENTS}}"
omx ask throng --via-mise "{{ARGUMENTS}}"
```

`omx ask throng --via-mise` explicitly downloads and runs pinned Throng 0.5.20 via mise/Aqua with project mise config disabled. It requires `mise` on PATH and network access on first use.

If needed, adapt to the user's installed CLI variant while keeping local execution as the default path. Do not silently switch to an MCP or remote provider when the local binary is missing.

## Artifact requirement

`omx ask` writes the markdown artifact automatically to:

```text
.omx/artifacts/<provider>-<slug>-<timestamp>.md
```

`<provider>` is `claude`, `gemini`, or `throng`; `<slug>` is derived from the original task; and `<timestamp>` is the ISO timestamp with `:` and `.` replaced by `-`. If you run a provider CLI directly instead, save the same markdown structure at this path.

Minimum artifact sections:
1. Original user task
2. Backend and final prompt sent to the CLI
3. Raw CLI output
4. Concise summary
5. Action items / next steps

Task: {{ARGUMENTS}}
