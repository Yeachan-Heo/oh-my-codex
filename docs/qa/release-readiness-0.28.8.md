# Release readiness: v0.28.8

## Compare range

- Previous tag: `v0.28.7` (`9f7da9d7a3e6038ad750d298a98c7a26a8949f41`).
- Dev source: `7aceed46c5cfd8d415010d8a046aa03f9f9d1c5e` (10 commits/PRs: #4857, #4858, #4859, #4861, #4862, #4866, #4867, #4868, #4869, #4870).
- Candidate branch: `release/v0.28.8`, created from `origin/main` `9f7da9d7a3e6038ad750d298a98c7a26a8949f41` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.28.8` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4857, #4858, #4859, #4861, #4862, #4866, #4867, #4868, #4869, #4870. All fix existing notepad section mapping, Rust tmux literal handling, measurement harness validation, managed digest matching, leader activity probing, agent TOML escaping, generated plugin AGENTS refresh, SessionStart guidance accuracy, or wiki YAML array parsing without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.8.md](../release-notes-0.28.8.md) (10 PRs: #4857, #4858, #4859, #4861, #4862, #4866, #4867, #4868, #4869, #4870).
- Highlights: mapped `notepad_read` working section to the `WORKING MEMORY` heading (#4857); kept CR/LF out of Rust direct literal tmux sends (#4858; #4330); verified the durable anchor heading target in the measurement harness (#4859; #4524); normalized whitespace-padded policy separators in the managed digest (#4861; #4578); skipped leader branch git probes when HUD activity is fresh (#4862; #4326); escaped backslashes and control characters in generated agent TOML (#4866); auto-refreshed generated-only plugin AGENTS model-table drift (#4867; #4865); re-checked worktree dirtiness on `SessionStart` (#4868; #4864); scoped dirty-worktree guidance to root startup sessions (#4869; #4863); and respected quoted boundaries in wiki YAML flow arrays (#4870).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.28.8`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.28.8`, matching the release tag expected by `generate-release-body` template validation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.8` -> `main` titled `release: v0.28.8` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.8`, and verify the tag-triggered Release workflow and npm publish readback.
