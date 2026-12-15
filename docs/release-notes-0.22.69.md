# oh-my-codex v0.22.69

Original target date: 2026-12-15

Compare range: `v0.22.68..release/0.22.69` (full changelog: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.68...v0.22.69)

## Highlights

- **Read-only guidance inspection and AGENTS.md lifecycle hardening:** `omx guidance inspect` reports guidance sources, managed duplicates, channel totals, and marker/policy/model-boundary diagnostics without writing (#4529, #4530, #4536, #4541, #4547, #4548, #4553, #4556, #4559, #4560, #4568, #4569, #4571, #4573, #4580, #4581). Setup, uninstall, doctor, agents-init, and shared worker guidance now preserve user-authored and manual content when managed headers are duplicated, misplaced, malformed, fenced, or quoted (#4526, #4527, #4528, #4531, #4534, #4535, #4540, #4544, #4546, #4549, #4554, #4555, #4561, #4562, #4572, #4576, #4577).
- **HUD performance and terminal rendering:** frame/session/mode/Git discovery reuses observations, skips noncanonical detail reads, and avoids exceptions for missing paths (#4477, #4478, #4480-#4483, #4490, #4492-#4493, #4495-#4499, #4502, #4504, #4508, #4512, #4516, #4518, #4532, #4539, #4542). Attached panes avoid redundant clears and writes while resize repair respects backoff and adaptive authority (#4505, #4509, #4511, #4513, #4515, #4545, #4552). HUD authority ticks fingerprint the resolved Team state root (#4579).
- **Code-review and ralplan continuation:** authorized code-review repairs reuse existing reviewer lanes and follow-through is bounded to four active-session PR review slots (#4503, #4550); ralplan revisions reuse the Planner lane (#4494).
- **Runtime and CLI fixes:** resume follows symlinked session directories (#4470), scoped Chinese and Japanese goal routing follows the CJK counting fix (#4471), Darwin helper startup is separated from request deadlines (#4474), supervision targets one exact active session with clarified flags (#4488, #4489), and retained dead detached leaders are cleaned when tmux clears `pane_pid` (#4566).
- **Guidance and template fixes:** the doctor explains preserved agent files without model fields (#4500), model tables show configured reasoning effort and custom provider inheritance (#4541, #4547), template escalation rules are stated once (#4476), and shared worker guidance preserves shadowed-skill rules and example indentation (#4535, #4546, #4549).
- **CI metadata workflows:** PR checks and size labeling move off `pull_request_target` to permissionless metadata workflows (#4570).
- **Dependencies and test infrastructure:** serde_json, serde, and `@types/node` were refreshed (#4557, #4558, #4563); real-tmux composer, question, notification, and hook coverage expanded alongside fixture isolation and Darwin lease stress (#4472, #4473, #4475, #4484, #4491, #4501, #4507, #4514, #4517, #4533, #4538, #4543, #4564, #4575). HUD watcher polling state is documented separately from authority files (#4485).

## Fixes / compatibility notes

- No migration steps. Run `omx update` to upgrade.
- Guide inspection is read-only; refresh paths preserve existing manual blocks and explicit user policy instead of overwriting ambiguous guidance.
- Shared worker guidance keeps the existing ownership precedence while reporting duplicates and preserving fenced or quoted examples.
- Dependency updates are limited to compatible patch/minor bumps.

## Merged PR inventory

- [#4470](https://github.com/Yeachan-Heo/oh-my-codex/pull/4470) fix(resume): recognize symlinked session directories (@Yeachan-Heo)
- [#4471](https://github.com/Yeachan-Heo/oh-my-codex/pull/4471) fix(hooks): route scoped Chinese and Japanese goals after CJK counting fix (@Yeachan-Heo)
- [#4472](https://github.com/Yeachan-Heo/oh-my-codex/pull/4472) test(runner): verify per-file timeouts under CPU contention (@Yeachan-Heo)
- [#4473](https://github.com/Yeachan-Heo/oh-my-codex/pull/4473) test(cli): isolate permission fixtures from inherited OMX_ROOT (@Yeachan-Heo)
- [#4474](https://github.com/Yeachan-Heo/oh-my-codex/pull/4474) fix(state): separate Darwin helper startup from request deadlines (@Yeachan-Heo)
- [#4475](https://github.com/Yeachan-Heo/oh-my-codex/pull/4475) test(hud): wait for the watchdog PID before ending reconciliation (@Yeachan-Heo)
- [#4476](https://github.com/Yeachan-Heo/oh-my-codex/pull/4476) fix(template): state leader and worker escalation rules once (@Yeachan-Heo)
- [#4477](https://github.com/Yeachan-Heo/oh-my-codex/pull/4477) perf(hud): reuse the current usable session pointer observation (@Yeachan-Heo)
- [#4478](https://github.com/Yeachan-Heo/oh-my-codex/pull/4478) perf(hud): avoid rechecking indeterminate owners within a tick (@Yeachan-Heo)
- [#4480](https://github.com/Yeachan-Heo/oh-my-codex/pull/4480) perf(hud): reuse the frame session ID for notify and mode reads (@Yeachan-Heo)
- [#4481](https://github.com/Yeachan-Heo/oh-my-codex/pull/4481) perf(hud): stamp each git directory once per label lookup (@Yeachan-Heo)
- [#4482](https://github.com/Yeachan-Heo/oh-my-codex/pull/4482) perf(hud): resolve the mode directory once per frame (@Yeachan-Heo)
- [#4483](https://github.com/Yeachan-Heo/oh-my-codex/pull/4483) perf(hud): probe each remote once per git label refresh (@Yeachan-Heo)
- [#4484](https://github.com/Yeachan-Heo/oh-my-codex/pull/4484) test(cli): isolate resume fixtures from inherited OMX roots (@Yeachan-Heo)
- [#4485](https://github.com/Yeachan-Heo/oh-my-codex/pull/4485) docs(hud): distinguish watcher polling state from authority files (@Yeachan-Heo)
- [#4488](https://github.com/Yeachan-Heo/oh-my-codex/pull/4488) fix(cli): clarify supervision sampling, publishing and polling flags (@Yeachan-Heo)
- [#4489](https://github.com/Yeachan-Heo/oh-my-codex/pull/4489) fix(supervision): target one exact active OMX session without fallback (@Yeachan-Heo)
- [#4490](https://github.com/Yeachan-Heo/oh-my-codex/pull/4490) perf(hud): resolve Windows worktree layout once per Git label refresh (@Yeachan-Heo)
- [#4491](https://github.com/Yeachan-Heo/oh-my-codex/pull/4491) ci: exercise mode lease stress on Darwin (@Yeachan-Heo)
- [#4492](https://github.com/Yeachan-Heo/oh-my-codex/pull/4492) perf(hud): read Windows remote config once per Git label refresh (@Yeachan-Heo)
- [#4493](https://github.com/Yeachan-Heo/oh-my-codex/pull/4493) perf(hud): read runtime snapshot without executable discovery (@Yeachan-Heo)
- [#4494](https://github.com/Yeachan-Heo/oh-my-codex/pull/4494) fix(ralplan): reuse Planner lane for revisions (@iqdoctor)
- [#4495](https://github.com/Yeachan-Heo/oh-my-codex/pull/4495) perf(hud): reuse the frame base directory for session modes (@Yeachan-Heo)
- [#4496](https://github.com/Yeachan-Heo/oh-my-codex/pull/4496) perf(hud): reuse the frame base directory for subagent tracking (@Yeachan-Heo)
- [#4497](https://github.com/Yeachan-Heo/oh-my-codex/pull/4497) perf(hud): reuse the session metadata root for frame reads (@Yeachan-Heo)
- [#4498](https://github.com/Yeachan-Heo/oh-my-codex/pull/4498) perf(hud): reuse the session ID resolved for frame metadata (@Yeachan-Heo)
- [#4499](https://github.com/Yeachan-Heo/oh-my-codex/pull/4499) perf(hud): avoid exceptions for absent Git fingerprint files (@Yeachan-Heo)
- [#4500](https://github.com/Yeachan-Heo/oh-my-codex/pull/4500) fix(doctor): explain when setup preserves agent files without model fields (@wangxingzhen)
- [#4501](https://github.com/Yeachan-Heo/oh-my-codex/pull/4501) test(notifications): check guarded drafts and direct submits against real tmux (@Yeachan-Heo)
- [#4502](https://github.com/Yeachan-Heo/oh-my-codex/pull/4502) perf(hud): skip phase probes for hidden teams (@Yeachan-Heo)
- [#4503](https://github.com/Yeachan-Heo/oh-my-codex/pull/4503) docs/test(code-review): bound PR follow-through slots (@iqdoctor)
- [#4504](https://github.com/Yeachan-Heo/oh-my-codex/pull/4504) perf(hud): skip detail reads for modes absent from canonical state (@Yeachan-Heo)
- [#4505](https://github.com/Yeachan-Heo/oh-my-codex/pull/4505) fix(hud): overwrite steady single-line frames without blanking the pane (@Yeachan-Heo)
- [#4507](https://github.com/Yeachan-Heo/oh-my-codex/pull/4507) test(hooks): verify SDK draft and submit bytes in real tmux (@Yeachan-Heo)
- [#4508](https://github.com/Yeachan-Heo/oh-my-codex/pull/4508) perf(hud): skip stale mirror reads while authoritative autopilot is visible (@Yeachan-Heo)
- [#4509](https://github.com/Yeachan-Heo/oh-my-codex/pull/4509) fix(hud): skip identical single-line writes in attached owned panes (@Yeachan-Heo)
- [#4510](https://github.com/Yeachan-Heo/oh-my-codex/pull/4510) perf(hud): avoid repeating failed Windows Git layout walks (@Yeachan-Heo)
- [#4511](https://github.com/Yeachan-Heo/oh-my-codex/pull/4511) fix(hud): avoid blanking oversized panes while resize authority is unknown (@Yeachan-Heo)
- [#4512](https://github.com/Yeachan-Heo/oh-my-codex/pull/4512) perf(hud): skip noncanonical Team and Ultragoal detail reads (@Yeachan-Heo)
- [#4513](https://github.com/Yeachan-Heo/oh-my-codex/pull/4513) fix(hud): respect repair backoff on failed direct resizes (@Yeachan-Heo)
- [#4514](https://github.com/Yeachan-Heo/oh-my-codex/pull/4514) test(question): verify single and batch submit bytes in real tmux (@Yeachan-Heo)
- [#4515](https://github.com/Yeachan-Heo/oh-my-codex/pull/4515) fix(hud): skip clearing unchanged multiline frames in attached owned panes (@Yeachan-Heo)
- [#4516](https://github.com/Yeachan-Heo/oh-my-codex/pull/4516) perf(hud): share the subagent activity summary within a frame (@Yeachan-Heo)
- [#4517](https://github.com/Yeachan-Heo/oh-my-codex/pull/4517) test(team): distinguish direct and queued composer bytes in real tmux (@Yeachan-Heo)
- [#4518](https://github.com/Yeachan-Heo/oh-my-codex/pull/4518) perf(hud): avoid exceptions for missing .git ancestors during layout discovery (@Yeachan-Heo)
- [#4526](https://github.com/Yeachan-Heo/oh-my-codex/pull/4526) fix(uninstall): retain explicit user policy in generated AGENTS.md (@Yeachan-Heo)
- [#4527](https://github.com/Yeachan-Heo/oh-my-codex/pull/4527) fix(team): detect duplicate managed guidance in shared worker instructions (@Yeachan-Heo)
- [#4528](https://github.com/Yeachan-Heo/oh-my-codex/pull/4528) fix(agents): preserve AGENTS.md when managed delimiters are malformed (@Yeachan-Heo)
- [#4529](https://github.com/Yeachan-Heo/oh-my-codex/pull/4529) feat(cli): inspect guidance files and managed duplicates read-only (@Yeachan-Heo)
- [#4530](https://github.com/Yeachan-Heo/oh-my-codex/pull/4530) fix(doctor): flag malformed inline AGENTS.md policy before refresh (@Yeachan-Heo)
- [#4531](https://github.com/Yeachan-Heo/oh-my-codex/pull/4531) fix(setup): keep native delegation independent of Team wording (@Yeachan-Heo)
- [#4532](https://github.com/Yeachan-Heo/oh-my-codex/pull/4532) perf(hud): skip noncanonical detail reads in layout projection (@Yeachan-Heo)
- [#4533](https://github.com/Yeachan-Heo/oh-my-codex/pull/4533) test(team): distinguish idle Claude and Codex worker submissions in real tmux (@Yeachan-Heo)
- [#4534](https://github.com/Yeachan-Heo/oh-my-codex/pull/4534) fix(setup): preserve local AGENTS guidance on Team opt-out refresh (@Yeachan-Heo)
- [#4535](https://github.com/Yeachan-Heo/oh-my-codex/pull/4535) fix(team): preserve user rules mentioning shadowed skills (@Yeachan-Heo)
- [#4536](https://github.com/Yeachan-Heo/oh-my-codex/pull/4536) fix(guidance): validate shared fragments and targets before writing (@Yeachan-Heo)
- [#4538](https://github.com/Yeachan-Heo/oh-my-codex/pull/4538) test(notifications): probe line breaks in guarded and direct tmux drafts (@Yeachan-Heo)
- [#4539](https://github.com/Yeachan-Heo/oh-my-codex/pull/4539) perf(hud): reuse frame Git layout for Guardex finish reads (@Yeachan-Heo)
- [#4540](https://github.com/Yeachan-Heo/oh-my-codex/pull/4540) fix(agents-init): preserve whitespace and blank manual notes on refresh (@Yeachan-Heo)
- [#4541](https://github.com/Yeachan-Heo/oh-my-codex/pull/4541) fix(guidance): show configured leader reasoning effort in model table (@Yeachan-Heo)
- [#4542](https://github.com/Yeachan-Heo/oh-my-codex/pull/4542) perf(hud): skip Ultragoal detail reads when the plan takes precedence (@Yeachan-Heo)
- [#4543](https://github.com/Yeachan-Heo/oh-my-codex/pull/4543) test(team): distinguish bracketed draft line breaks from submits (@Yeachan-Heo)
- [#4544](https://github.com/Yeachan-Heo/oh-my-codex/pull/4544) fix(agents-init): preserve edits made during rendering and backup (@Yeachan-Heo)
- [#4545](https://github.com/Yeachan-Heo/oh-my-codex/pull/4545) fix(hud): back off successful resizes that leave the same height mismatch (@Yeachan-Heo)
- [#4546](https://github.com/Yeachan-Heo/oh-my-codex/pull/4546) fix(team): keep Markdown example indentation in shared worker guidance (@Yeachan-Heo)
- [#4547](https://github.com/Yeachan-Heo/oh-my-codex/pull/4547) fix(guidance): reflect custom provider inheritance in native role rows (@Yeachan-Heo)
- [#4548](https://github.com/Yeachan-Heo/oh-my-codex/pull/4548) fix(inventory): exclude linked guidance files and parent directories (@Yeachan-Heo)
- [#4549](https://github.com/Yeachan-Heo/oh-my-codex/pull/4549) fix(team): preserve inline overlay examples in shared worker guidance (@Yeachan-Heo)
- [#4550](https://github.com/Yeachan-Heo/oh-my-codex/pull/4550) fix(code-review): reuse reviewer lanes for requested repairs (@iqdoctor)
- [#4552](https://github.com/Yeachan-Heo/oh-my-codex/pull/4552) fix(hud): yield detached resizes to the adaptive watcher (@Yeachan-Heo)
- [#4553](https://github.com/Yeachan-Heo/oh-my-codex/pull/4553) fix(guidance): flag overlapping model and policy boundaries during inspection (@Yeachan-Heo)
- [#4554](https://github.com/Yeachan-Heo/oh-my-codex/pull/4554) fix(team): exclude fenced examples from managed duplicate warnings (@Yeachan-Heo)
- [#4555](https://github.com/Yeachan-Heo/oh-my-codex/pull/4555) fix(agents-init): skip refresh when guidance follows the manual block (@Yeachan-Heo)
- [#4556](https://github.com/Yeachan-Heo/oh-my-codex/pull/4556) fix(guidance): ignore fenced marker examples during inspection (@Yeachan-Heo)
- [#4557](https://github.com/Yeachan-Heo/oh-my-codex/pull/4557) chore(deps): bump serde_json from 1.0.154 to 1.0.157 (@dependabot)
- [#4558](https://github.com/Yeachan-Heo/oh-my-codex/pull/4558) chore(deps): bump serde from 1.0.229 to 1.0.230 (@dependabot)
- [#4559](https://github.com/Yeachan-Heo/oh-my-codex/pull/4559) fix(guidance): preserve literal model names when inserting the capability table (@Yeachan-Heo)
- [#4560](https://github.com/Yeachan-Heo/oh-my-codex/pull/4560) fix(guidance): identify unmatched start and end delimiters during inspection (@Yeachan-Heo)
- [#4561](https://github.com/Yeachan-Heo/oh-my-codex/pull/4561) fix(agents-init): preserve malformed manual blocks even with --force (@Yeachan-Heo)
- [#4562](https://github.com/Yeachan-Heo/oh-my-codex/pull/4562) fix(team): preserve shared worker policy quoting its closing marker (@Yeachan-Heo)
- [#4563](https://github.com/Yeachan-Heo/oh-my-codex/pull/4563) chore(deps-dev): bump @types/node from 26.6.11 to 26.6.12 (@dependabot)
- [#4564](https://github.com/Yeachan-Heo/oh-my-codex/pull/4564) test(hooks): check pending draft bytes after SDK bullet insertion failure (@Yeachan-Heo)
- [#4566](https://github.com/Yeachan-Heo/oh-my-codex/pull/4566) fix(cli): clean retained dead leaders when tmux clears pane_pid (@Yeachan-Heo)
- [#4568](https://github.com/Yeachan-Heo/oh-my-codex/pull/4568) fix(guidance): report intact policy alongside orphaned markers (@Yeachan-Heo)
- [#4569](https://github.com/Yeachan-Heo/oh-my-codex/pull/4569) fix(guidance): show separate channel totals in text inspection (@Yeachan-Heo)
- [#4571](https://github.com/Yeachan-Heo/oh-my-codex/pull/4571) fix(guidance): report multiple managed regions despite other marker errors (@Yeachan-Heo)
- [#4572](https://github.com/Yeachan-Heo/oh-my-codex/pull/4572) fix(agents-init): preserve guidance before misplaced or duplicate managed headers (@Yeachan-Heo)
- [#4570](https://github.com/Yeachan-Heo/oh-my-codex/pull/4570) fix(actions): replace pull_request_target with isolated metadata workflows (@Yeachan-Heo)
- [#4573](https://github.com/Yeachan-Heo/oh-my-codex/pull/4573) fix(guidance): exclude fenced policy examples alongside orphan markers (@Yeachan-Heo)
- [#4575](https://github.com/Yeachan-Heo/oh-my-codex/pull/4575) test(guidance): resolve the temporary fixture directory (@ev78394)
- [#4576](https://github.com/Yeachan-Heo/oh-my-codex/pull/4576) fix(team): preserve fenced worker marker examples in shared guidance (@Yeachan-Heo)
- [#4577](https://github.com/Yeachan-Heo/oh-my-codex/pull/4577) fix(uninstall): preserve explicit policy inside managed AGENTS.md sections (@Yeachan-Heo)
- [#4579](https://github.com/Yeachan-Heo/oh-my-codex/pull/4579) fix(hud): fingerprint OMX_TEAM_STATE_ROOT in authority tick (@Yeachan-Heo)
- [#4580](https://github.com/Yeachan-Heo/oh-my-codex/pull/4580) fix(guidance): flag multiple model table regions during inspection (@Yeachan-Heo)
- [#4581](https://github.com/Yeachan-Heo/oh-my-codex/pull/4581) fix(guidance): preserve CRLF when refreshing the model table (@Yeachan-Heo)

Note: #4491 references issue #4449 in its commit subject; #4449 is not a merged PR. Draft #4323 is excluded.

## Validation

See [docs/qa/release-readiness-0.22.69.md](./qa/release-readiness-0.22.69.md).
