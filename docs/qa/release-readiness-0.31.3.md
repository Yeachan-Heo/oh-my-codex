# Release readiness: v0.31.3

## Compare range

- Previous tag: `v0.31.2` (`223c10d2f8ef7a979b3e2e28f1dbbc2b7bba673c` merge of release PR #4989; release commit `46a1b7d75973160d6f88854b3e6abc013ccc1680`).
- Main source: `223c10d2f8ef7a979b3e2e28f1dbbc2b7bba673c` (merged `v0.31.2` release PR #4989).
- Dev source: `73c244112967238238bb4f20d3efabcf3cbc9999` (1 merged PR: #4990 `fb793a357`, closing issue #4987). Dev CI run `52020965501` for this commit is `completed`/`success`.
- Candidate branch: `release/v0.31.3`, created from `origin/main` `223c10d2f8ef7a979b3e2e28f1dbbc2b7bba673c` and carrying `origin/dev` via a two-parent merge (merge commit `5a128077d`, parents `223c10d2f8ef7a979b3e2e28f1dbbc2b7bba673c` and `73c244112967238238bb4f20d3efabcf3cbc9999`).
- Compare inventory (`git log v0.31.2..origin/dev`): 3 commits, 1 PR (#4990).
- Versioning: patch bump to `0.31.3` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PR: #4990 only; it is a bug fix hardening question pane ownership and adding regression tests.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.31.3.md](../release-notes-0.31.3.md) (1 PR: #4990 by @Yeachan-Heo).
- Highlights: `omx question` binds UI placement and answer return to the verified session-owned tmux pane, fails closed on pane conflicts, finalizes runtime process ownership before building launch arguments, and adds regression tests (#4990; closes #4987).

## Local gates

- `npm ci`: completed (172 packages; `node_modules` untracked and not committed).
- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.31.3`: passed (`[version-sync] OK package=0.31.3 workspace=0.31.3 tag=v0.31.3`).
- `node --test dist/cli/__tests__/version-sync-contract.test.js`: passed (2/2).
- `npm run lint`: passed (`biome lint src`, 998 files checked; only the pre-existing Biome config deprecation notice).
- `git diff --check`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.31.3`; `generate-release-body.js --template RELEASE_BODY.md --out ...` validation passed with `GITHUB_REF_NAME=v0.31.3` (local run replaces contributors/compare only because release tags are not present locally).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.31.2 HEAD` passed.

## Known gaps

- CI run IDs for the release PR are not available until the release PR is opened and CI starts; record the release PR `CI Status` run ID after opening the PR.
- Dev CI run `52020965501` for `73c244112967238238bb4f20d3efabcf3cbc9999` is completed/success.

## Remaining gates

- Open release PR `release/v0.31.3` -> `main` titled `release: v0.31.3` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase), tag `v0.31.3`, and verify the tag-triggered Release workflow and npm publish readback.
