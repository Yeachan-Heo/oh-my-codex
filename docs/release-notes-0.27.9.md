# oh-my-codex v0.27.9

Original target date: 2026-12-22

## Changed

- **Analyze skill causal research workflow:** `skills/analyze/SKILL.md` and `plugins/oh-my-codex/skills/analyze/SKILL.md` now post provisional hypotheses after the initial inspection, each stating the evidence that would refute it; bound the causal research loop (step-1 revision reset at most twice, exit on Established / no likely status-changing check / two consecutive no-change passes); separate candidate labels (leading, live, ruled out) from the conclusion's Status (Established, Probable, Unresolved); and use a single Confidence definition. `omx-capabilities.lock.json` and `src/hooks/__tests__/analyze-skill-contract.test.ts` were updated accordingly (#4803, #4807; closes #4806).

## Fixed

- **code-intel single-file diagnostics:** single-file `code-intel` diagnostics now respect the requested file path and severity, preserve diagnostics reported under aliases of the same file, and handle symlinked or case-variant paths by stable file identity (#4802).
- **APFS lease namespace identity:** mode-binding lease namespace identity now remains stable across reboots by deriving durable evidence from the inherited directory descriptor through the `omx-runtime namespace-identity` helper, while preserving existing mode-binding lease behavior (#4805).
- **Docs Check whitespace failures:** the Docs Check workflow now propagates `git diff --check` whitespace failures instead of masking them and fetches enough history to diff against the parent commit (#4801).

## Compatibility notes

- Run `omx update` to upgrade.
- Existing analyze outputs remain valid; candidate labels and the bounded loop are guidance changes.
- code-intel filtering only narrows results to the requested path and severity; APFS lease namespace identity stays compatible within the same boot.

## Versioning rationale

Patch bump from `0.27.8` to `0.27.9` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4801, #4802, #4803, #4805, #4807. None adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release.

## Merged PR inventory

- [#4801](https://github.com/Yeachan-Heo/oh-my-codex/pull/4801) ci: propagate whitespace failures in Docs Check (@wufei-png)
- [#4802](https://github.com/Yeachan-Heo/oh-my-codex/pull/4802) fix(code-intel): respect file paths and severity in single-file diagnostics (@wufei-png)
- [#4803](https://github.com/Yeachan-Heo/oh-my-codex/pull/4803) feat(analyze): strengthen causal research workflow (@iqdoctor)
- [#4805](https://github.com/Yeachan-Heo/oh-my-codex/pull/4805) fix(state): keep APFS lease namespace identity stable across reboots (@kasparsj)
- [#4807](https://github.com/Yeachan-Heo/oh-my-codex/pull/4807) fix(analyze): bound causal loop and separate candidate labels (@Yeachan-Heo; closes #4806)

## Validation

See [docs/qa/release-readiness-0.27.9.md](./qa/release-readiness-0.27.9.md).
