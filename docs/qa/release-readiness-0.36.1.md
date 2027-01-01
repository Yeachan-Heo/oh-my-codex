# Release readiness: v0.36.1

## Scope and metadata

- Dev source: `65efb31054c329e64aeefbbfed88cf9697df4b7b` (also `origin/dev`).
- Main source: `13d778424bcf01b91eaef33cadb345ba2967cfc1` (the v0.36.0 release merge, tag `v0.36.0`), already an ancestor of `dev` `65efb31054c329e64aeefbbfed88cf9697df4b7b`.
- Candidate branch: `release/v0.36.1`, based on `dev` `65efb31054c329e64aeefbbfed88cf9697df4b7b` without rebase or reset.
- Compare inventory (`git log v0.36.0..HEAD`): 5 commits (1 merge commit), 3 PRs (#5127, #5128, #5131). #5127 carries the dev sync with v0.36.0 and the base version bump to 0.36.1.
- Versioning: patch release from `0.36.0` to `0.36.1` because #5128 and #5131 change agent instructions only, with no new command, option, config source, or file section; `--ticket` is a handoff field, not a command-line option. Included PRs: #5127, #5128, #5131.
- Version metadata: `package.json`, `package-lock.json` (root and `packages[""]`), `Cargo.toml`, `Cargo.lock` workspace members (`omx-api`, `omx-explore-harness`, `omx-mux`, `omx-runtime`, `omx-runtime-core`, `omx-sparkshell`), and `plugins/oh-my-codex/.codex-plugin/plugin.json` set to `0.36.1`.
- Prior release: v0.36.0 tag object `c8e71ab106c2fe7dd82a3e7d2f9c6fd97e862d4d` (commit `13d778424bcf01b91eaef33cadb345ba2967cfc1`); publication status was not checked as part of this local preparation.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.36.1.md](../release-notes-0.36.1.md) (3 PRs in the compare range; #5128 by @iqdoctor; #5131 for issue #5130).
- Highlights: when `planning_routing.owner` is `"planner"` in Autopilot Ralplan, the dedicated Planner writes and revises the named `.omx/plans/prd-<slug>.md` and `.omx/plans/test-spec-<slug>.md` files and any existing named `.omx/specs/` file; the Leader names those paths and either the existing spec file or the actual source artifact, does not invent a spec file, and must not take over or prohibit those edits (#5128 by @iqdoctor). On an Autopilot Planner handoff, the Leader states the `--ticket: yes|no` field, which defaults to `no`; tracker issues are created only when the user asked for tickets or approved creating them in this task and the project actively uses its configured tracker, and Autopilot does not stop to offer tickets (#5131, issue #5130). These are agent instructions in the Ralplan skill and Planner prompt, not enforced by a hook or command. Known limit: `omx autopilot start` does not record `planning_routing` (only the keyword hook does, in `src/hooks/keyword-detector.ts:921`), so the dedicated-Planner rule does not take effect for runs started that way. v0.36.0 synced back into `dev` with the base version bumped to 0.36.1 (#5127).

## Local gates

- `npm ci`: completed (`node_modules` untracked and not committed).
- `npm run build`: passed.
- `npm run build:runtime`: passed (`omx-runtime` 0.36.1 built; build output untracked and not committed).
- `node dist/scripts/check-version-sync.js --tag v0.36.1`: passed (`[version-sync] OK package=0.36.1 workspace=0.36.1 tag=v0.36.1`).
- `npm run lint`: passed (1015 files checked; one Biome configuration deprecation notice about the `recommended` field, no lint errors).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (24 canonical skill directories and plugin metadata verified; capabilities lock ok; prompt guidance check ok; catalog check ok).
- `npm run verify:prompt-guidance`: passed (prompt guidance check ok).
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets verified).
- Related tests: passed (666 passed, 0 skipped, 0 failed; `node --test` reported 666 tests, 52 suites, 0 failures).
  - `dist/autopilot/__tests__/completion-gate-advisory.test.js`: 6 passed, 0 skipped, 0 failed.
  - `dist/autopilot/__tests__/fsm.test.js`: 5 passed, 0 skipped, 0 failed.
  - `dist/autopilot/__tests__/planner-routing.test.js`: 6 passed, 0 skipped, 0 failed.
  - `dist/capabilities/__tests__/lockfile.test.js`: 7 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/autopilot-run-state.test.js`: 42 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/autopilot.test.js`: 6 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/capabilities.test.js`: 7 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/doctor-artifact-ownership.test.js`: 5 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/package-bin-contract.test.js`: 2 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/ralplan-advisory.test.js`: 10 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/ralplan-bootstrap-3181.test.js`: 6 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/ralplan-child-binding-3212.test.js`: 1 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/ralplan.test.js`: 11 passed, 0 skipped, 0 failed.
  - `dist/goal-workflows/__tests__/artifacts.test.js`: 5 passed, 0 skipped, 0 failed.
  - `dist/goal-workflows/__tests__/codex-goal-capability.test.js`: 5 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/autopilot-skill-contract.test.js`: 7 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/issue-3293-autopilot-handoff.test.js`: 12 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/prompt-guidance-catalog.test.js`: 16 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/prompt-guidance-contract.test.js`: 14 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/prompt-guidance-fragments.test.js`: 4 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/prompt-guidance-scenarios.test.js`: 3 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/prompt-guidance-wave-two.test.js`: 14 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/prompt-refactor-contract.test.js`: 16 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/ralplan-advisory-keyword.test.js`: 12 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/skill-catalog-hygiene.test.js`: 3 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/skill-guidance-contract.test.js`: 17 passed, 0 skipped, 0 failed.
  - `dist/modes/__tests__/base-autopilot-gates.test.js`: 1 passed, 0 skipped, 0 failed.
  - `dist/modes/__tests__/base-autopilot-mode-inference.test.js`: 4 passed, 0 skipped, 0 failed.
  - `dist/planning/__tests__/approved-execution-lifecycle-matrix.test.js`: 4 passed, 0 skipped, 0 failed.
  - `dist/planning/__tests__/approved-launch-hint-lineage-matrix.test.js`: 7 passed, 0 skipped, 0 failed.
  - `dist/planning/__tests__/artifacts.test.js`: 49 passed, 0 skipped, 0 failed.
  - `dist/planning/__tests__/markdown-structure.test.js`: 21 passed, 0 skipped, 0 failed.
  - `dist/ralplan/__tests__/advisory-activation.test.js`: 29 passed, 0 skipped, 0 failed.
  - `dist/ralplan/__tests__/advisory-detached-transition.test.js`: 3 passed, 0 skipped, 0 failed.
  - `dist/ralplan/__tests__/advisory.test.js`: 44 passed, 0 skipped, 0 failed.
  - `dist/ralplan/__tests__/documented-leader-preflight.test.js`: 54 passed, 0 skipped, 0 failed.
  - `dist/ralplan/__tests__/runtime.test.js`: 31 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/generated-artifact-drift.test.js`: 6 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/issue-3369-autopilot-ralplan-state-machine.test.js`: 0 tests (the compiled suite contains an empty describe block).
  - `dist/scripts/__tests__/issue-4809-autopilot-ralplan-e2e.test.js`: 9 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/issue-4809-native-ralplan-lane-reuse.test.js`: 12 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/issue-5001-native-ralplan-replacement-handoff.test.js`: 16 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/ralplan-advisory-hook.test.js`: 12 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/reasoning-artifact-contract.test.js`: 2 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/sync-prompt-guidance-fragments.test.js`: 9 passed, 0 skipped, 0 failed.
  - `dist/team/__tests__/followup-planner.test.js`: 12 passed, 0 skipped, 0 failed.
  - `dist/ultragoal/__tests__/artifacts.test.js`: 99 passed, 0 skipped, 0 failed.
- `git diff --check`: passed.
- `node dist/scripts/generate-release-body.js --template RELEASE_BODY.md --out <output> --current-tag v0.36.1 --previous-tag v0.36.0 --repo Yeachan-Heo/oh-my-codex`: passed using a temporary local tag removed immediately after the check.
- Ancestry: `git merge-base --is-ancestor origin/dev HEAD`, `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/main origin/dev`, and `git merge-base --is-ancestor v0.36.0 HEAD`: passed.
- Built CLI smoke check in a disposable git workspace with a disposable home and Codex home: `omx --version` printed `oh-my-codex v0.36.1` (Node.js v22.18.0, linux x64). The packaged Ralplan skill (`skills/ralplan/SKILL.md` and its plugin mirror `plugins/oh-my-codex/skills/ralplan/SKILL.md`) and Planner prompt (`prompts/planner.md`) contain the new rules: exact `.omx/plans/prd-<slug>.md` and `.omx/plans/test-spec-<slug>.md` paths, no invented spec file, the Leader must not prohibit the Planner's assigned artifact edits, and the `--ticket: yes|no` handoff field defaults to `no` with user approval required.

## Known gaps

- CI run IDs for the dev commits and for this release PR are not available locally; record the release PR `CI Status` run ID after opening the PR.
- No publication, tag, push, or GitHub release was performed at doc time; all verification above is local.
- No `v0.36.1` tag exists at doc time; the temporary local tag used for the release-body check was deleted after the check.

## Remaining gates

- Open release PR `release/v0.36.1` -> `main` titled `release: v0.36.1` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.36.1` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.36.1` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.36.1` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.36.1`.
