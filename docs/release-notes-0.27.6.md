# oh-my-codex v0.27.6

Original target date: 2026-12-22

## Changed

- **Analyze skill root-cause guidance:** The analyze skill now distinguishes causal from non-causal questions, traces causal chains with cited evidence for each material link while comparing material alternatives, calibrates findings as Established, Probable, or Unresolved, separates Evidence, Inference, and Unknown claims, limits output to relevant sections, and bounds read-only analysis with the smallest safe discriminating probe when uncertainty remains; the plugin mirror, capabilities lock digest, and skill contract test were updated accordingly (#4790).

## Compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.
- No migration steps are required; the change only updates analyze skill guidance, its plugin mirror, the capabilities lock digest, and the skill contract test.

## Versioning rationale

Patch bump from `0.27.5` to `0.27.6` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4790. Despite the `feat(analyze)` prefix, it strengthens guidance within the existing analyze skill without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release.

## Merged PR inventory

- [#4790](https://github.com/Yeachan-Heo/oh-my-codex/pull/4790) feat(analyze): strengthen root-cause guidance (@iqdoctor)

Note: #4789 is the previous release PR for v0.27.5 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.27.6.md](./qa/release-readiness-0.27.6.md).
