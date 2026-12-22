# oh-my-codex v0.27.8

Original target date: 2026-12-22

## Highlights

- **Native OMX sessions for Paseo-managed Codex agents:** In plugin mode, the hook launcher now recognizes a direct `codex app-server` child of `Paseo Daemon` on macOS and Linux, verifies the Paseo agent ID against the app-server launch arguments, and validates the transcript and workspace before routing the hook through the existing native session checks. The native handler still decides session ownership; a different process layout or unavailable process information leaves the route inactive. Troubleshooting guidance covers missing native session bindings, `omx doctor`, `npm run build:runtime` for local development builds, and the rule not to fabricate session pointers (#4800; fixes #4799).

## Versioning

Patch bump from `0.27.7` to `0.27.8` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PR: #4800. It fixes existing plugin-mode native session initialization for Paseo-managed Codex agents by extending the hosted-hook route with narrow process, transcript, and workspace verification; it adds no new user-facing capability, configuration source, CLI surface, data source, or workflow capability, so this is a patch release.

## Compatibility

No migration steps beyond running `omx update`. Existing Codex Desktop, CLI, and Team hook routes are unchanged; the Paseo route activates only for a verified direct Paseo app-server hook.

## Verification

`release/v0.27.8` carries `dev` `135dceba57d49e802648430ab0e25bfeb6dd2e41` via a two-parent merge `63dad02ae76cecb9ee076782cd15f3e3f7a90338` on top of `main` `7715a53f844a8dd2fe3f9b777540cd89cfe7cc76` (v0.27.7). Dev CI run `51094006637` at `135dceba5` is queued and monitored before merge. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.27.8.md`.

## Contributors

Thanks to @kasparsj.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.7...v0.27.8
