# Release readiness: v0.22.69

## Compare range

- Previous tag: `v0.22.68` (`f9fb1055f5c96bf7f89af75690aa04d97bf9a110`), main release merged in #4469.
- Candidate: `release/0.22.69` from `dev` `44feba89e4cf303a7ad270d5ac7ea58faea42c7f` (includes #4570, #4576, #4577, #4579, #4580, and #4581 merged after the initial `501f5d7c9705dda761ad3066712ecb24bd304aec` base), with a two-parent back-merge of `v0.22.68` (`847940ab2757fef19b013e045e9b1e29d4157f5c`) to restore tag ancestry before release prep.
- Range: `v0.22.68..release/0.22.69` (95 merged PRs plus the back-merge and dev merge commits).
- Ancestry: `git merge-base --is-ancestor v0.22.68 HEAD` passed after the back-merge.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.22.69.md](../release-notes-0.22.69.md) (95 PRs, #4470-#4581).
- Highlights: guidance inspection and AGENTS.md lifecycle protection (#4529, #4530, #4536, #4540, #4541, #4544, #4547, #4548, #4553, #4556, #4559, #4560, #4568, #4569, #4571, #4572, #4573); HUD performance and rendering (#4477, #4478, #4480-#4483, #4490, #4492-#4493, #4495-#4499, #4502, #4504-#4505, #4508-#4513, #4515-#4516, #4518, #4532, #4539, #4542, #4545, #4552); code-review and ralplan lane reuse (#4494, #4503, #4550); runtime/CLI fixes (#4470, #4471, #4474, #4488, #4489, #4566); dependency updates (#4557, #4558, #4563).
- #4491 references issue #4449 in its commit subject; #4449 is not a merged PR. Draft #4323 is excluded.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 957 files; configuration migration warning only)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `node dist/scripts/check-version-sync.js`: passed (`package=0.22.69 workspace=0.22.69`)
- Targeted tests: 92/92 passed across `code-review-skill-contract`, `mission`, `skill-guidance-contract`, `lockfile`, `generated-artifact-drift`, `generate-release-body`, and `prompt-inventory`; `npm run test:plugin-boundaries:compiled` passed 7/7.
- `generate-release-body.js` validation with local tag `v0.22.69`: passed; generated body includes `## Contributors`, the correct `Full Changelog` link, and all highlights. Local shortlog contributor names (Bellman, dependabot[bot], ev78394, Valeriy Pavlovich, wxz) were reviewed against the GitHub compare API for the range, which maps to @Yeachan-Heo, @dependabot[bot], @ev78394, @iqdoctor, and @wangxingzhen; the release-workflow API path will emit those handles.

## CI run IDs

- CI run IDs for candidate `501f5d7c9705dda761ad3066712ecb24bd304aec`: [run 49562217283](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49562217283), success. Merged PRs #4570, #4576, #4577, #4579, #4580, and #4581 passed their exact-head checks before merge to `44feba89`.
- Release candidate CI: pending PR/first push CI for the pushed `release/0.22.69` head.

## Known gaps

- `v0.22.68` was not an ancestor of `dev` `501f5d7c`; the release branch includes a two-parent merge of `v0.22.68` to incorporate the 0.22.68 release fixes and satisfy the release compare-range ancestry check. The merge resolved code-review skill and capabilities-lock conflicts in favor of the newer dev guidance while retaining the 0.22.68 reviewed-head-SHA contracts.
- Full `npm test` was not run locally; dev CI on candidate `501f5d7c` passed. A broader local changed-test batch requires the native `omx-runtime` binary (`npm run build:runtime`) for ralplan/team state-lock tests and was not completed in this lane.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
