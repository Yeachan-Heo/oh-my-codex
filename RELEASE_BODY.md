# oh-my-codex v0.27.7

Original target date: 2026-12-22

## Highlights

- **Resume exit hint points at the leader session:** An explicit or session resume id is now resolved to its leader/root session before the exit resume hint is printed, using Codex rollout `session_meta` (`attached_thread`, `tui_side_chat`, `forked_from_id`, `parent_thread_id`, `session_id`) and OMX `subagent-tracking.json` leader mappings. A leader is never guessed: when a side-chat or thread id has no resolvable leader mapping it is labeled as such and the resume command stays scoped to that thread, while normal sessions and the live-owner/detach path behave as before (#4797; fixes #4796).
- **AGENTS.md template compacted by kind of rule:** The always-loaded template shrinks from 27,023 to 19,476 bytes by moving each rule to the document or skill that owns it: team model resolution to `docs/shared/agent-tiers.md`, supervisor tmux handoff safety and team compositions/pipelines to `skills/team/SKILL.md`, and deep-interview questioning plus `omx question` receipt and cleanup procedure details to their skills with the template pointing there. The plugin mirror, capabilities lock digest, and deep-interview contract test were updated accordingly (#4795).
- **Dependency refresh:** `@modelcontextprotocol/sdk` 1.32.2 -> 1.32.3, `typescript` 7.0.2 -> 7.1.2 (dev), `@biomejs/biome` 2.6.10 -> 2.6.11 (dev) (#4791, #4792, #4793).

## Versioning

Patch bump from `0.27.6` to `0.27.7` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4791, #4792, #4793, #4795, #4797. #4795 relocates existing template rules into the docs and skills that own them without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability; #4797 fixes the existing resume exit hint; #4791, #4792, and #4793 are dependency currency updates, so this is a patch release.

## Compatibility

No migration steps beyond running `omx update`. Because rules moved out of the always-loaded template, existing `AGENTS.md` files change on the next `omx setup` / `omx update` under the current write policy, and the deep-interview questioning plus `omx question` receipt rule now loads with `$deep-interview` instead of the always-loaded template, so `omx question` calls made outside that skill no longer see it. Resume hint behavior changes only for explicit/session resume ids that resolve to a leader or that are side-chat/thread ids.

## Verification

`release/v0.27.7` carries `dev` `72b3e7af4eabb3136027e917febd33a7074ddd90` via a two-parent merge `7b3085debe2a91c7fca174bf31f0f01544815c76` on top of `main` `ed3a84db08d7b753072b20c99f705b274cf7d972` (v0.27.6). Dev CI run `51032891421` at `72b3e7af4` completed successfully (2026-12-22T11:02:02Z). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.27.7.md`.

## Contributors

Thanks to @dependabot and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.6...v0.27.7