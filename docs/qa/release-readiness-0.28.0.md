# Release readiness: v0.28.0

## Compare range

- Previous tag: `v0.27.9` (`5ddf3c0d504dfb3f49b473926d1b65187225cd38`).
- Dev source: `f68e18ac6098542ecf52d25fc2084fceff87ea3c` (5 commits/PRs: #4808, #4811, #4814, #4815, #4816).
- Candidate branch: `release/v0.28.0`, created from `origin/main` `5ddf3c0d504dfb3f49b473926d1b65187225cd38` and carrying `origin/dev` via a two-parent merge (`65f169d85`).
- Versioning: minor bump to `0.28.0` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4808, #4811, #4814, #4815, #4816. #4808 changes user-visible launch and session-context behavior (removes default `model_instructions_file` injection, delivers OMX leader context solely through native `SessionStart` hooks, expands managed hook matcher/context limits, and adds launch readiness warnings); #4814 adds a user-facing Ralplan replacement advisory with structured reason recording plus persisted dispatch telemetry, so the bump is minor rather than patch. #4811 and #4816 are tests/docs and telemetry hardening for #4809; #4815 is a HUD lifecycle fix.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.0.md](../release-notes-0.28.0.md) (5 PRs: #4808, #4811, #4814, #4815, #4816).
- Highlights: native `SessionStart` hooks become the single leader session-context channel with managed hook matcher/context-limit changes and readiness warnings (#4808); Ralplan native dispatch telemetry, non-blocking replacement advisory, and `new_lane_reason` recording (#4814, #4816), with contract and regression coverage (#4811); HUD native child lifecycle stays in sync with tracker roster (#4815; fixes #4813).
- #4817 is the previous v0.27.9 release-body follow-up and is excluded from this range.

## Local gates

- `node dist/scripts/check-version-sync.js --tag v0.28.0`: passed (package/workspace/tag all `0.28.0`).
- Release-body template validation with a temporary local `v0.28.0` tag passed during generation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.0` -> `main` titled `release: v0.28.0` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.0`, and verify the tag-triggered Release workflow and npm publish readback.
