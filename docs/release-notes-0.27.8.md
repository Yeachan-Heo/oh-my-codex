# oh-my-codex v0.27.8

Original target date: 2026-12-22

## Fixed

- **Native OMX sessions for Paseo-managed Codex agents:** In plugin mode, the hook launcher now recognizes a direct `codex app-server` child of `Paseo Daemon` on macOS and Linux, verifies the Paseo agent ID against the app-server launch arguments, and validates the transcript and workspace before routing the hook through the existing native session checks. The native handler still decides session ownership; a different process layout or unavailable process information leaves the route inactive. Troubleshooting guidance was added for missing native session bindings, including `omx doctor`, `npm run build:runtime` for local development builds, and a warning not to fabricate session pointers (#4800; fixes #4799).

## Compatibility notes

- Run `omx update` to upgrade.
- Existing Codex Desktop, CLI, and Team hook routes are unchanged; the Paseo route activates only for a verified direct Paseo app-server hook.

## Versioning rationale

Patch bump from `0.27.7` to `0.27.8` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PR: #4800. It fixes existing plugin-mode native session initialization for Paseo-managed Codex agents by extending the hosted-hook route with narrow process, transcript, and workspace verification; it adds no new user-facing capability, configuration source, CLI surface, data source, or workflow capability, so this is a patch release.

## Merged PR inventory

- [#4800](https://github.com/Yeachan-Heo/oh-my-codex/pull/4800) fix(plugin): initialize native OMX sessions for Paseo-managed Codex agents (@kasparsj)

## Validation

See [docs/qa/release-readiness-0.27.8.md](./qa/release-readiness-0.27.8.md).
