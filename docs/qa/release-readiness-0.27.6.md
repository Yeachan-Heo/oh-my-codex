# Release readiness: v0.27.6

## Compare range

- Previous tag: `v0.27.5` (`ab87da6adb1635561dc30ab56dc4d3023b22e1b9`), main release merged in #4789.
- Candidate: `release/v0.27.6` from `main` `ab87da6adb1635561dc30ab56dc4d3023b22e1b9`, which carries `dev` `543b323c29da3496192a49f1b545f88761d0aa50` via two-parent merge `809502eab6df7a3dcd458920a775a896c04b3d52` (includes #4790).
- Range: `v0.27.5..release/v0.27.6` (1 product PR plus the dev merge and v0.27.6 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.27.5 HEAD` passed; `git merge-base --is-ancestor origin/main HEAD` passed; `git merge-base --is-ancestor origin/dev HEAD` passed.
- Versioning: patch bump to `0.27.6` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4790. Despite the `feat(analyze)` prefix, it strengthens guidance within the existing analyze skill without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so the bump is patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.27.6.md](../release-notes-0.27.6.md) (1 PR: #4790).
- Highlights: The analyze skill now distinguishes causal from non-causal questions, traces causal chains with cited evidence for each material link while comparing material alternatives, calibrates findings as Established, Probable, or Unresolved, separates Evidence, Inference, and Unknown claims, limits output to relevant sections, and bounds read-only analysis with the smallest safe discriminating probe when uncertainty remains; the plugin mirror, capabilities lock digest, and skill contract test were updated accordingly (#4790).
- #4789 is the previous release PR for v0.27.5 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (checked 966 files)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (24 canonical skill directories verified, capabilities lock ok, prompt guidance ok, catalog check ok)
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.27.6)
- `node dist/scripts/check-version-sync.js --tag v0.27.6`: passed (`package=0.27.6 workspace=0.27.6 tag=v0.27.6`)
- Targeted tests: passed (20 pass, 0 fail, 0 skipped across 5 files) covering `dist/hooks/__tests__/analyze-skill-contract.test.js`, `dist/scripts/__tests__/generate-release-body.test.js`, `dist/cli/__tests__/version.test.js`, `dist/cli/__tests__/version-sync-contract.test.js`, and `dist/utils/__tests__/version.test.js`.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.27.5 HEAD`: passed.
- `git merge-base --is-ancestor origin/main HEAD`: passed.
- `git merge-base --is-ancestor origin/dev HEAD`: passed.

## CI run IDs

- Dev CI for `543b323c2` (#4790): run `50988447219`, completed success.
- Release candidate CI: pending PR/first push CI for `release/v0.27.6`.

## Known gaps

- Full `npm test` not run locally; PR CI full suite must pass on the final release PR head before merging.
- `generate-release-body.js` tag-time validation was not run locally because this lane must not create tags; the PR/full release workflow must validate the release body from the final `v0.27.6` tag. Contributors were reviewed against the merged PR author (`@iqdoctor`) and prior release-train sentence format.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main` with a two-parent merge commit pinned to the reviewed head, annotated tag `v0.27.6` triggering the Release workflow, dispatched CI npm publish success, and post-publication verification. Do not record publication until the GitHub release assets and npm readback are verified.
