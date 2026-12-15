# oh-my-codex v0.22.69

Original target date: 2026-12-15

## Highlights

- `omx guidance inspect` provides read-only guidance inspection and diagnostics while setup, uninstall, doctor, agents-init, and shared worker guidance preserve user-authored and manual AGENTS.md content (#4529, #4530, #4536, #4540, #4541, #4544, #4547, #4548, #4553, #4556, #4559, #4560, #4568, #4569, #4571, #4572, #4573, #4576, #4577, #4580, #4581).
- HUD frame/session/mode/Git discovery reuses observations and skips noncanonical detail reads; attached pane writes and resize repair avoid redundant clears and respect backoff (#4477, #4478, #4480-#4483, #4490, #4492-#4493, #4495-#4499, #4502, #4504-#4505, #4508-#4513, #4515-#4516, #4518, #4532, #4539, #4542, #4545, #4552); authority ticks fingerprint the resolved Team state root (#4579).
- Authorized code-review repairs reuse existing reviewer lanes and follow-through is bounded to four active-session PR review slots (#4503, #4550); ralplan revisions reuse the Planner lane (#4494).
- Resume recognizes symlinked session directories (#4470), scoped Chinese and Japanese goal routing is fixed (#4471), supervision targets one exact active session with clarified flags (#4488, #4489), and retained dead detached leaders are cleaned when tmux clears `pane_pid` (#4566).
- Shared worker guidance preserves shadowed-skill rules, Markdown example indentation, inline/fenced examples, and policy quoting its closing marker (#4527, #4535, #4546, #4549, #4554, #4562, #4576); model-table refresh preserves CRLF line endings (#4581).
- PR metadata checks and size labeling use isolated permissionless workflows instead of `pull_request_target` (#4570).
- Dependency updates refresh serde_json, serde, and `@types/node` (#4557, #4558, #4563).

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `44feba89e4cf303a7ad270d5ac7ea58faea42c7f` (plus the release prep commit). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.22.69.md`.

## Contributors

Thanks to @dependabot, @ev78394, @iqdoctor, @wangxingzhen, and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.68...v0.22.69
