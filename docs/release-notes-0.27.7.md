# oh-my-codex v0.27.7

Original target date: 2026-12-22

## Changed

- **AGENTS.md template compacted by kind of rule:** The always-loaded template is reduced from 27,023 to 19,476 bytes by moving each rule to the document or skill that owns it. Team model resolution moved to `docs/shared/agent-tiers.md`; supervisor tmux handoff safety and team compositions/pipelines moved to `skills/team/SKILL.md` (with the `code-review` reference updated); deep-interview questioning, the `omx question` receipt details, and cleanup procedure details now live only in `skills/deep-interview/SKILL.md` and `skills/ai-slop-cleaner/SKILL.md`, with the template pointing there. The plugin mirror, capabilities lock digest, and deep-interview contract test were updated accordingly (#4795).

## Fixed

- **Resume exit hint points at the leader session:** An explicit or session resume id is now resolved to its leader/root session before the exit resume hint is printed, using Codex rollout `session_meta` (`attached_thread`, `tui_side_chat`, `forked_from_id`, `parent_thread_id`, `session_id`) and OMX `subagent-tracking.json` leader mappings. A leader is never guessed: when a side-chat or thread id has no resolvable leader mapping it is labeled as such and the resume command stays scoped to that thread. Existing behavior for normal sessions and the live-owner/detach path is preserved (#4797; fixes #4796).

## Dependencies

- `@modelcontextprotocol/sdk` 1.32.2 -> 1.32.3 (#4792).
- `typescript` 7.0.2 -> 7.1.2, development dependency (#4791).
- `@biomejs/biome` 2.6.10 -> 2.6.11, development dependency (#4793).

## Compatibility notes

- Run `omx update` to upgrade.
- `templates/AGENTS.md` and the plugin mirror shrink because rules moved to the docs and skills that own them, so existing files change on the next `omx setup` / `omx update` under the current write policy.
- The deep-interview questioning and `omx question` receipt rule that used to load from the always-loaded template now loads with `$deep-interview`, so `omx question` calls made outside that skill no longer see it.
- Resume hint behavior changes only for explicit/session resume ids that resolve to a leader or that are side-chat/thread ids; normal sessions and the live-owner/detach path are unchanged.

## Versioning rationale

Patch bump from `0.27.6` to `0.27.7` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4791, #4792, #4793, #4795, #4797. #4795 relocates existing rules into the docs and skills that own them without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability; #4797 fixes the existing resume exit hint; #4791, #4792, and #4793 are dependency currency updates, so this is a patch release.

## Merged PR inventory

- [#4791](https://github.com/Yeachan-Heo/oh-my-codex/pull/4791) build(deps-dev): bump typescript from 7.0.2 to 7.1.2 (@dependabot)
- [#4792](https://github.com/Yeachan-Heo/oh-my-codex/pull/4792) build(deps): bump @modelcontextprotocol/sdk from 1.32.2 to 1.32.3 (@dependabot)
- [#4793](https://github.com/Yeachan-Heo/oh-my-codex/pull/4793) build(deps-dev): bump @biomejs/biome from 2.6.10 to 2.6.11 (@dependabot)
- [#4795](https://github.com/Yeachan-Heo/oh-my-codex/pull/4795) refactor(template): compact AGENTS.md by kind of rule (#4310) (@Yeachan-Heo)
- [#4797](https://github.com/Yeachan-Heo/oh-my-codex/pull/4797) fix(resume): point exit hint at leader session (#4796) (@Yeachan-Heo)

Note: #4794 is the previous release PR for v0.27.6 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.27.7.md](./qa/release-readiness-0.27.7.md).