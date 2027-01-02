# oh-my-codex v0.37.0

Original target date: 2027-01-02

## Highlights

- **`omx update --codex` also updates Codex CLI:** stable updates (default, `--stable`, or no channel flag) run `codex update` after the OMX update succeeds, and `omx update --dev --codex` runs `npm install -g @openai/codex@alpha`. Without `--codex`, Codex is not touched (#5144, requested by @iqdoctor for #5143).
- **Flags work in any order and are validated first:** `--codex` may appear before or after `--stable` or `--dev`. Unknown flags and the mutually exclusive `--dev --stable` combination are rejected before anything is updated (#5144).
- **The Codex step runs only after a non-failed OMX update:** if the OMX update fails, Codex is not updated. The Codex step runs when OMX is already up to date and when OMX runs from a source checkout, where the OMX self-update itself is skipped (#5144).
- **Codex output is shown live, and failures keep a completed OMX update:** if the Codex command is missing, exits non-zero, or is terminated by a signal, OMX prints a warning naming the command to run manually and exits with status 1, while keeping a completed OMX update (#5144).
- **LongMemory MCP setup guide:** `docs/longmemory-integration.md` documents connecting LongMemory's own MCP server to Codex directly, with no OMX adapter or OMX dependency (#5142 by @Nightmaregodss).

## Compatibility notes

- `--codex` is opt-in. Without it, `omx update`, `omx update --stable`, and `omx update --dev` leave Codex untouched.
- Stable updates run `codex update`; dev updates (`--dev --codex`) run `npm install -g @openai/codex@alpha`. Update flags may appear in any order. Unknown flags and `--dev --stable` are rejected before any OMX update or Codex step starts.
- If the OMX update fails, the Codex step does not run. If OMX is already up to date or runs from a source checkout where its self-update is skipped, the Codex step still runs when `--codex` is given.
- The Codex command's output is shown live. If the command is missing, exits non-zero, or is terminated by a signal, OMX prints the manual command to run and exits with status 1. A completed OMX update is kept.
- `docs/longmemory-integration.md` adds no OMX code, dependency, or adapter. It uses LongMemory's own MCP server through Codex's MCP configuration and requires Node.js 20 or newer.

## Versioning rationale

This is a minor release: #5144 adds a user-facing CLI option (`--codex` on `omx update`) that also updates Codex CLI, which is a new user-facing capability. #5142 adds a documentation page for LongMemory's own MCP server with no OMX code or dependency change, and #5141 brings v0.36.3 back into `dev` and bumps the base version to 0.36.4. Included PRs: #5141, #5142, #5144.

## Merged PR inventory

- [#5141](https://github.com/Yeachan-Heo/oh-my-codex/pull/5141) chore(dev): sync dev with main v0.36.3 and bump base version to 0.36.4
- [#5142](https://github.com/Yeachan-Heo/oh-my-codex/pull/5142) docs: document LongMemory MCP server setup for Codex (by @Nightmaregodss)
- [#5144](https://github.com/Yeachan-Heo/oh-my-codex/pull/5144) feat(update): add --codex to omx update to also update Codex CLI (issue #5143, requested by @iqdoctor)

## Contributors

Thanks to @iqdoctor for requesting issue #5143, and to @Nightmaregodss for #5142.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.36.3...v0.37.0
