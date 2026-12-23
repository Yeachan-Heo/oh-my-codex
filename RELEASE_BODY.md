# oh-my-codex v0.27.9

Original target date: 2026-12-22

## Highlights

- **Analyze skill: bounded causal research workflow:** `skills/analyze/SKILL.md` (and its plugin mirror) now forms provisional hypotheses after initial inspection with explicit refuting evidence, bounds the causal research loop (step-1 revision reset at most twice; exit on Established, no likely status-changing check, or two consecutive no-change passes), separates candidate labels (**leading**, **live**, **ruled out**) from the conclusion's Status (**Established**, **Probable**, **Unresolved**), and uses a single Confidence definition (#4803, #4807; closes #4806).
- **code-intel single-file diagnostics:** single-file `code-intel` diagnostics now respect the requested file path and severity, preserve diagnostics reported under aliases of the same file, and handle symlinked or case-variant paths by stable file identity (#4802).
- **APFS lease namespace identity:** mode-binding lease namespace identity now remains stable across reboots by deriving durable evidence from the inherited directory descriptor through the `omx-runtime namespace-identity` helper, while preserving existing mode-binding lease behavior (#4805).
- **Docs Check whitespace propagation:** the Docs Check workflow now propagates `git diff --check` whitespace failures instead of masking them and fetches enough history to diff the change against its parent commit (#4801).

## Versioning

Patch bump from `0.27.8` to `0.27.9` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4801, #4802, #4803, #4805, #4807. None adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability: the analyze skill wording and loop bounds change, code-intel filtering and APFS lease identity are fixes, and the Docs Check change is CI hardening, so this is a patch release.

## Compatibility

No migration steps beyond running `omx update`. Existing analyze outputs remain valid; candidate labels and the bounded loop are guidance changes. code-intel filtering only narrows results to the requested path and severity, and APFS lease namespace identity stays compatible within the same boot.

## Verification

`release/v0.27.9` carries `dev` `ece9d5c70b8836e677cae77ad58a60b6e7099607` (PRs #4801, #4802, #4803, #4805, #4807) on top of `main` `8e59a2ce5b4253879ba577ffe73baa3ea2f18380` (v0.27.8). Release PR #4810 (head `0139a4fa9ca575decf2d7a4b86b765c6cde3516e`) merged as `70e43888c2d7ac8404f6cc93f53b8e157f370444` and was tagged `v0.27.9`. The first Release workflow run failed only on this stale `RELEASE_BODY.md` template (it still carried the v0.27.8 heading); this follow-up PR updates the release body and readiness notes without changing shipped code, after which the tag is moved to the corrected `main` commit and the Release workflow re-runs. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.27.9.md`.

## Contributors

Thanks to @kasparsj, @wufei-png, and Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.8...v0.27.9
