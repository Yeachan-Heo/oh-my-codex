# oh-my-codex v0.35.0

Original target date: 2026-12-31

## Highlights

- **Per-call model and reasoning-effort selection for `omx ask throng`:** `omx ask throng --model "codex/<model>@<effort>"` (or `--model=...`) passes the selector to Throng for one call and leaves the configured default alone when omitted. It requires Throng 0.6 or newer and works for a Throng on `PATH` or with `--via-mise`. The saved ask artifact records the requested selector as "Requested model"; effective settings are reported only when the backend confirms them (#5112, reported by @ev78394).
- **Autopilot reports a skipped UltraQA separately from an executed pass:** completion validation now distinguishes an executed clean UltraQA pass, a policy-permitted skip, a required skip without a waiver, and missing or malformed QA evidence. State may record `qa_required: true` in Autopilot state or a `verification_boundary`, and `qa_waiver: { "reason": "<text>", "session_id"?: "<id>" }` when a skip is allowed; a skip without a matching waiver records `ultraqa-skip-unwaived` and with a matching waiver `ultraqa-skip`. Advisories preserve skip and waiver reasons, terminal status reports skipped outcomes instead of clean completion, and accepted policy-permitted skips sync completion evidence and clear `return_to_ralplan_reason`. The advisory remains advisory and does not block completion (#5110, reported by @ev78394).
- **`omx ask throng --via-mise` downloads Throng 0.6.8 from GitLab:** the mise spec is now `gitlab:mattbusel/throng@0.6.8` instead of the removed GitHub source that provided Throng 0.5.20. `--via-mise` supports Linux x64/arm64 and Windows x64 only and needs mise 2025.7.7 or newer. On other platforms, including macOS, it stops with a message to install Throng on `PATH` and omit `--via-mise` (#5113).
- **Generated AGENTS.md guidance schema link resolves after installation:** the generated line is now a link to `https://github.com/Yeachan-Heo/oh-my-codex/blob/v<installed-version>/docs/guidance-schema.md` instead of a checkout-relative path. `omx setup` and `omx agents init` render the link from the installed package or plugin version (#5111, reported by @ev78394).
- **tmux warnings for Team and HUD only when the command really runs them:** the hook no longer treats quoted text, heredoc text, shell comments, or other mentions of `omx team`/`omx hud` as invoking the commands. It detects the commands at shell command positions, including wrapped and compound invocations and `command`/`exec`/`npx -c` options (#5099, reported by @ev78394).

## Documentation and chores

- Autopilot skill guidance now uses `omx autopilot start`, `status`, `next`, and `advance` for supervisor lifecycle and reserves `omx state write`/`clear` for lifecycle and recovery operations (#5107, reported by @ev78394).
- The ask skill lists Throng and documents the real artifact filename `.omx/artifacts/<provider>-<slug>-<timestamp>.md`; a contract test keeps the skill in sync with the CLI provider list and artifact writer (#5106, reported by @ev78394).
- Ultragoal docs and Team guidance distinguish ordinary from strict completion, include `--strict` in final checkpoint examples alongside `--quality-gate-json`, and emit a `final_strict_story` command template in Team runtime guidance (#5109, reported by @ev78394).
- Added a package contract test that guards `@iarna/toml` as a production dependency (#5114 by @iqdoctor).
- Brought the v0.34.2 release back into `dev` and set the base version to 0.34.3 (#5098).
- Added tests for Throng `--model` and `--via-mise`, the ask and Autopilot skill contracts, Team/HUD command detection, the guidance schema link, UltraQA advisories, and Ultragoal docs/Team guidance; refreshed progressive-guidance measurements and plugin mirrors.

## Compatibility notes

- `omx ask throng --via-mise` now needs mise 2025.7.7 or newer, has no macOS build, and installs a different Throng version from a different host: Throng 0.6.8 from GitLab instead of Throng 0.5.20 from the removed GitHub source. Linux x64/arm64 and Windows x64 are supported; on other platforms install Throng on `PATH` and omit `--via-mise`.
- `omx ask throng --model` requires Throng 0.6 or newer and works with a Throng on `PATH` or with `--via-mise`. Omitting `--model` preserves the configured Throng default. The artifact records the requested selector; effective settings are reported only when the backend confirms them.
- Autopilot reports skipped UltraQA as `ultraqa-skip` or `ultraqa-skip-unwaived` in advisories and terminal status; this is advisory only and does not block completion. Existing runs need no change; record `qa_required: true` and, when a skip is allowed, `qa_waiver` only if your plan or verification boundary requires them.
- The tmux capability warning appears only when a hook command actually invokes `omx team` or `omx hud`. No hook syntax or configuration changes are needed.
- Generated AGENTS.md files pick up the versioned guidance schema link when regenerated by `omx setup` or `omx agents init`; existing files keep their current line until regenerated. No configuration change is needed.

## Versioning rationale

This is a minor release: #5112 adds a user-facing CLI option (`--model` on `omx ask throng`), which is a new user-facing capability even though the other ask change (#5113) is a behavior fix. #5113 changes the `--via-mise` download host, Throng version, supported platforms, and mise requirement; #5110, #5111, and #5099 are behavior fixes; #5106, #5107, and #5109 are skill and documentation corrections; #5114 adds a runtime-dependency test; and #5098 is the dev sync with the base version bump to 0.34.3. Included PRs: #5098, #5099, #5106, #5107, #5109, #5110, #5111, #5112, #5113, #5114.

## Merged PR inventory

- [#5098](https://github.com/Yeachan-Heo/oh-my-codex/pull/5098) chore(dev): sync dev with main v0.34.2 and bump base version to 0.34.3
- [#5099](https://github.com/Yeachan-Heo/oh-my-codex/pull/5099) fix(hooks): warn about omx team/hud only when the command really runs them (issue #5097, reported by @ev78394)
- [#5106](https://github.com/Yeachan-Heo/oh-my-codex/pull/5106) docs(ask): list Throng and the real artifact file name in the ask skill (issue #5104, reported by @ev78394)
- [#5107](https://github.com/Yeachan-Heo/oh-my-codex/pull/5107) docs(autopilot): use the supervisor commands to start and resume runs (issue #5103, reported by @ev78394)
- [#5109](https://github.com/Yeachan-Heo/oh-my-codex/pull/5109) docs(ultragoal): include --strict in final checkpoint examples (issue #5101, reported by @ev78394)
- [#5110](https://github.com/Yeachan-Heo/oh-my-codex/pull/5110) fix(autopilot): report skipped UltraQA separately from an executed pass (issue #5100, reported by @ev78394)
- [#5111](https://github.com/Yeachan-Heo/oh-my-codex/pull/5111) fix(guidance): link the guidance schema so it resolves after installation (issue #5105, reported by @ev78394)
- [#5112](https://github.com/Yeachan-Heo/oh-my-codex/pull/5112) feat(ask): add per-call model selection for omx ask throng (issue #5102, reported by @ev78394)
- [#5113](https://github.com/Yeachan-Heo/oh-my-codex/pull/5113) fix(ask): download Throng from GitLab for --via-mise (issue #5108)
- [#5114](https://github.com/Yeachan-Heo/oh-my-codex/pull/5114) test: guard TOML runtime dependency (by @iqdoctor)

## Verification

`release/v0.35.0` is based on `dev` `7a4da9a178ca809c8ee7b64a95be0d346b1e585f`, which already contains `main` `11eb52f2c81c330a1c51b82fdc245c843531cd8f` (the v0.34.2 release merge). The range between `v0.34.2` and this release has 12 commits (2 merge commits) and 10 PRs (#5098, #5099, #5106, #5107, #5109, #5110, #5111, #5112, #5113, #5114 listed above). #5098 brought the v0.34.2 release back into `dev` and bumped the base version to 0.34.3. All local release gates and related tests passed; the local run details are recorded in `docs/qa/release-readiness-0.35.0.md`.

## Contributors

Thanks to @ev78394 for reporting issues #5097 and #5100-#5105, and to @iqdoctor for the `@iarna/toml` dependency guard (#5114).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.34.2...v0.35.0
