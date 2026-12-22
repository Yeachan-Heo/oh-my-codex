# oh-my-codex v0.27.6

Original target date: 2026-12-22

## Highlights

- **Analyze skill root-cause guidance strengthened:** The analyze skill now distinguishes causal from non-causal questions, traces causal chains with cited evidence for each material link while comparing material alternatives, calibrates findings as Established, Probable, or Unresolved, separates Evidence, Inference, and Unknown claims, limits output to relevant sections, and bounds read-only analysis with the smallest safe discriminating probe when uncertainty remains; the plugin mirror, capabilities lock digest, and skill contract test were updated accordingly (#4790).

## Versioning

Patch bump from `0.27.5` to `0.27.6` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4790. Despite the `feat(analyze)` prefix, it strengthens guidance within the existing analyze skill without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release.

## Compatibility

No migration steps beyond running `omx update`. No dependency changes in this release. The change only updates analyze skill guidance, its plugin mirror, the capabilities lock digest, and the skill contract test.

## Verification

`release/v0.27.6` carries `dev` `543b323c29da3496192a49f1b545f88761d0aa50` via a two-parent merge on top of `main` `ab87da6adb1635561dc30ab56dc4d3023b22e1b9` (v0.27.5). Dev CI run `50988447219` at `543b323c2` completed successfully. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.27.6.md`.

## Contributors

Thanks to @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.5...v0.27.6
