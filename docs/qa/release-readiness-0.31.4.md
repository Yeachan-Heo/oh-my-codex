# Release readiness: v0.31.4

## Compare range

- Previous tag: `v0.31.3` (`295e075de0f4304a74e4b0b26001268fa654f888` merge of release PR #4991; release commit `e14787c303f5fd61d388edd4660f4388ba2f0893`).
- Main source: `295e075de0f4304a74e4b0b26001268fa654f888` (merged `v0.31.3` release PR #4991).
- Dev source: `e715665c1135516be4bdb46c8ace52efe7736bb1` (3 merged PRs: #4992 `93cedd677`, #4994 `994a101ff`, #4995 `e715665c1`). Dev CI run `52051109410` for this commit is `completed`/`success`.
- Candidate branch: `release/v0.31.4`, created from `origin/main` `295e075de0f4304a74e4b0b26001268fa654f888` and carrying `origin/dev` via two-parent merges (merge commit `c42955dde` with parents `295e075de0f4304a74e4b0b26001268fa654f888` and `994a101ff19f0f6f4191f32f65d5d51f7b235471`, then merge commit `d43622771` with parents `c42955dde2a6e7018ef2a1d867569f21444dec4b` and `e715665c1135516be4bdb46c8ace52efe7736bb1` after `dev` advanced with #4995).
- Compare inventory (`git log v0.31.3..origin/dev`): 12 commits, 3 PRs (#4992, #4994, #4995).
- Versioning: patch bump to `0.31.4` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs: #4992, #4994, #4995; all three are fixes without a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.31.4.md](../release-notes-0.31.4.md) (3 PRs: #4992 by @iqdoctor; #4994 and #4995 by @ev78394).
- Highlights: `omx resume` resolves OMX session selectors and `--last` safely with fail-closed mapping validation and liveness-aware pointer guidance (#4992); malformed, unknown-schema, and foreign-cwd pointers keep inspection-only guidance (#4994); team worker bootstrap guidance prefers the installed `oh-my-codex:worker` plugin skill (#4995).

## Local gates

- `npm ci`: completed (172 packages; `node_modules` untracked and not committed).
- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.31.4`: passed (`[version-sync] OK package=0.31.4 workspace=0.31.4 tag=v0.31.4`).
- Focused Node tests (`omx-resume`, `resume`, `resume-hint`, `session-pointer-next-steps`, `launch-fallback`, `session`, `worker-bootstrap`, `progressive-guidance-measure`, `version-sync-contract`): passed (418/418).
- `npm run lint`: passed (`biome lint src`, 1000 files checked; only the pre-existing Biome config deprecation notice).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog).
- `git diff --check`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.31.4`; `generate-release-body.js --template RELEASE_BODY.md --out ...` validation passed with `GITHUB_REF_NAME=v0.31.4` using a temporary local tag removed immediately after the check (local run replaces contributors/compare only because the release tag is not published yet).
- `scripts/progressive-guidance/RESULTS.md`: baseline revision/measured-source fingerprint refreshed from `6634dc77dd7286b53e0ea3b8eacb54ac3678ea4f` (`c988d99212c817bb9ba5f02fd7d91c84c2e2be7c29a432e7f6fec895dc62c3c9`) to merged dev `e715665c1135516be4bdb46c8ace52efe7736bb1` (`31610115934e0cdf58ea7f123bdd9e7ed53e4e3742666bdc021fd6b34a988fae`) because #4992 changed a measured source (`src/scripts/codex-native-hook.ts`) after #4995's pre-merge measurement; focused measurement test passed (16/16).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.31.3 HEAD` passed.

## Known gaps

- CI run IDs for the release PR are not available until the release PR is opened and CI starts; record the release PR `CI Status` run ID after opening the PR.
- Dev CI run `52051109410` for `e715665c1135516be4bdb46c8ace52efe7736bb1` is completed/success.

## Remaining gates

- Open release PR `release/v0.31.4` -> `main` titled `release: v0.31.4` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase), tag `v0.31.4`, and verify the tag-triggered Release workflow and npm publish readback.
