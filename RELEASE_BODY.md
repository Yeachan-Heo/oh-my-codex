# oh-my-codex v0.33.0

Original target date: 2026-12-30

## Highlights

- **Conductor guidance can be turned off:** a new `conductor.enabled` option in the active `.omx-config.json` turns injected Conductor guidance off. Conductor is strict by default; only an explicit boolean `false` opts out, and a missing, malformed, or non-boolean value leaves it enabled. Setting it to `false` omits the Conductor contract and reuse guidance from Ultragoal instructions, Autopilot activation guidance, Ralph instructions, and persisted-subagent SessionStart guidance (including the Silver Rule). The option is meant for environments where native agent spawning or role routing is unavailable or detected incorrectly (#5067).
- **Exact Conductor contract and independent review ownership:** the Golden Rule now reads as the core delegation contract: Main never makes code changes directly, always delegates to specialized agents, and guides, reviews, and orchestrates. Main does not review or self-review; it delegates product edits to specialized performers, routes broad repository, issue, pull-request, and commit discovery to `explore`, and coordinates independent reviews. Main keeps orchestration, transport, and ledger writes. Repair review rules are explicit: re-review only an authorized repair with ownership and scope confirmed, reuse first-round reviewer lanes for authorized same-scope source-only repairs when available, evaluate changed source with new evidence, keep unresolved requests open, and check a clean replacement for newly introduced CRITICAL/HIGH regressions (#5067).
- **Recovery and replacement order:** a saved agent marked Unavailable after restart or a network error is retried once before one replacement for the same verified assignment, and the Leader is used for delegated work only if that replacement still fails. Required independent reviewers start clean and are never substituted by the Leader or author. SessionStart persisted-subagent guidance follows this order, and concise capability guidance replaces the Conductor contract when the option is off (#5067).
- **Saved-agent list follows the display limit when native continuation is unavailable:** SessionStart guidance for unavailable native continuation now lists saved agents up to the configured display limit, plus a count of omitted available ids, instead of listing every saved agent. Unavailable agents stay listed (#5067).

## Documentation and chores

- Added the contact address to the README (#5074).
- Added a gajae-way cross-link banner to the README (#5075).
- Brought the v0.32.4 release back into `dev` and set the base version to 0.32.5 (#5073).
- Documented the `conductor` option in the `.omx-config.json` reference and updated the canonical `AGENTS.md` templates (#5067).
- Added and updated tests for the conductor option, exact guidance text, recovery order, persisted-subagent SessionStart guidance, and the saved-agent display limit (#5067).

## Compatibility notes

- No action is needed for existing setups. Conductor guidance stays on, with the updated wording above, unless the active `.omx-config.json` explicitly sets `"conductor": { "enabled": false }`.
- To turn Conductor guidance off, add this to the active `.omx-config.json`:

  ```json
  {
    "conductor": {
      "enabled": false
    }
  }
  ```

- Turning it off only omits the injected Conductor contract and reuse guidance. Sandbox, approval, cross-session ownership, and privileged-operation boundaries stay in force, as do active workflow phases, role authenticity, review-evidence requirements, and the Ultragoal final quality gate. Native capability and recovery guidance still tells the agent when native subagents are unavailable. Missing, malformed, or non-boolean values leave Conductor enabled.

## Versioning rationale

This is a minor release: #5067 adds a new user-facing configuration option, `conductor.enabled`, in `.omx-config.json`, even though the commit uses a `fix(conductor)` prefix. The other changes are README documentation updates (#5074, #5075) and the dev sync with the base version bump (#5073).

## Merged PR inventory

- [#5067](https://github.com/Yeachan-Heo/oh-my-codex/pull/5067) fix(conductor): enforce exact contract and recovery order (@iqdoctor)
- [#5074](https://github.com/Yeachan-Heo/oh-my-codex/pull/5074) docs: add contact@layofflabs.com as the contact address
- [#5075](https://github.com/Yeachan-Heo/oh-my-codex/pull/5075) docs(readme): add gajae-way cross-link banner
- [#5073](https://github.com/Yeachan-Heo/oh-my-codex/pull/5073) chore(dev): sync dev with main v0.32.4

## Verification

`release/v0.33.0` is based on `dev` `0d750e55223906673ddfeb51fa403ba2af771b26` merged with `main` `f88b6b373891a00d09c8efe4242bb53e8428f7dd` at `fbdc38f38e3793d8f5dc9137c88a96639f765701`. The range between `v0.32.4` (`85d67d81d30fe8ea971b284b3c7500160f054995`) and this release has 7 commits (1 merge commit) and 4 PRs (#5067, #5073, #5074, #5075 listed above). #5073 brought the v0.32.4 release back into `dev` and bumped the base version to 0.32.5. All local release gates and related tests passed; the local run details are recorded in `docs/qa/release-readiness-0.33.0.md`.

## Contributors

Thanks to Bellman and @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.32.4...v0.33.0
