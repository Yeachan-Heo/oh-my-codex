# Release readiness: v0.31.5

## Compare range

- Previous tag: `v0.31.4` (`d89c13c48702f48ea4a10263477cb1a6d7e9368c` merge of release PR #4998; release commit `29ff075a150bac987bea26df414060bcd9a13d2c`).
- Main source: `d89c13c48702f48ea4a10263477cb1a6d7e9368c` (merged `v0.31.4` release PR #4998).
- Dev source: `e3e4808662df3b7106bea20b5ac6c618ac46fcb8` (1 merged PR: #4997 `e3e480866`, issue #4326). Dev CI run `52061562103` for this commit is `completed`/`success`.
- Candidate branch: `release/v0.31.5`, created from `origin/dev` `e3e4808662df3b7106bea20b5ac6c618ac46fcb8` and carrying `origin/main` `d89c13c48702f48ea4a10263477cb1a6d7e9368c` via a two-parent merge (merge commit `66f078465f75d630c2f456fa68f1122006e9a439`, parents `e3e4808662df3b7106bea20b5ac6c618ac46fcb8` and `d89c13c48702f48ea4a10263477cb1a6d7e9368c`).
- Compare inventory (`git log v0.31.4..origin/dev`): 1 commit, 1 PR (#4997).
- Versioning: patch bump to `0.31.5` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PR: #4997 only; it is a bug fix revalidating HUD state before the notify fallback watcher's side-effecting auto-nudge and adding regression tests without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.31.5.md](../release-notes-0.31.5.md) (1 PR: #4997 by @Yeachan-Heo).
- Highlights: the notify fallback watcher re-reads scoped `hud-state.json` once immediately before the side-effecting fallback auto-nudge when seeded with the shared cycle snapshot, records `hud_state_changed` and skips the nudge when the file is missing or `last_turn_at`/`turn_count` changed during the leader nudge tick, and still nudges unchanged stalled turns (#4997; #4326).

## Local gates

- `npm ci`: completed (172 packages; `node_modules` untracked and not committed).
- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.31.5`: passed (`[version-sync] OK package=0.31.5 workspace=0.31.5 tag=v0.31.5`).
- `node --test dist/cli/__tests__/version-sync-contract.test.js`: passed (2/2).
- `node --test dist/scripts/__tests__/notify-fallback-watcher-auto-nudge-hud-race.test.js`: passed (2/2).
- `node --test dist/scripts/__tests__/progressive-guidance-measure.test.js`: passed (16/16).
- `npm run lint`: passed (`biome lint src`, 1001 files checked; only the pre-existing Biome config deprecation notice).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog).
- `git diff --check`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.31.5`; `generate-release-body.js --template RELEASE_BODY.md --out ...` validation passed with `GITHUB_REF_NAME=v0.31.5` using a temporary local tag removed immediately after the check (local run replaces contributors/compare only because the release tag is not published yet).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.31.4 HEAD` passed.

## Known gaps

- CI run IDs for the release PR are not available until the release PR is opened and CI starts; record the release PR `CI Status` run ID after opening the PR.
- Dev CI run `52061562103` for `e3e4808662df3b7106bea20b5ac6c618ac46fcb8` is completed/success.

## Remaining gates

- Open release PR `release/v0.31.5` -> `main` titled `release: v0.31.5` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase), tag `v0.31.5`, and verify the tag-triggered Release workflow and npm publish readback.
