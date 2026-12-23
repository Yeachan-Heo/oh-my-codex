# Release readiness: v0.27.9

## Compare range

- Previous tag: `v0.27.8` (`8e59a2ce5b4253879ba577ffe73baa3ea2f18380`), main release merged in #4804.
- Dev source: `ece9d5c70b8836e677cae77ad58a60b6e7099607` (5 PRs: #4801, #4802, #4803, #4805, #4807).
- Candidate branch: `release/v0.27.9`, created from `origin/main` `8e59a2ce5b4253879ba577ffe73baa3ea2f18380` and carrying `dev` via merge; release PR #4810 (head `0139a4fa9ca575decf2d7a4b86b765c6cde3516e`) merged as `70e43888c2d7ac8404f6cc93f53b8e157f370444`.
- Versioning: patch bump to `0.27.9` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4801, #4802, #4803, #4805, #4807. #4803 and #4807 revise the analyze skill's causal research guidance and loop bounds; #4802 fixes code-intel single-file diagnostics; #4805 fixes APFS lease namespace identity; #4801 is CI whitespace propagation. None adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so the bump is patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.27.9.md](../release-notes-0.27.9.md) (5 PRs: #4801, #4802, #4803, #4805, #4807).
- Highlights: analyze skill gains a bounded causal research loop, hypotheses with refuting evidence posted after initial inspection, candidate labels separate from conclusion Status, and a single Confidence definition (#4803, #4807; closes #4806); code-intel single-file diagnostics respect path and severity with alias/symlink-safe identity (#4802); APFS lease namespace identity is stable across reboots via `omx-runtime namespace-identity` (#4805); Docs Check propagates `git diff --check` failures (#4801).
- #4804 is the previous release PR for v0.27.8 and is excluded from this range.

## Local gates

- Release PR #4810 checks: 29 pass, 3 skip, 0 fail at head `0139a4fa` (including full test suites, Rust gates, native builds).
- Release workflow run `51151493838`: native builds, prepare assets, and packed-install smoke test succeeded; `Publish Native Assets` failed only at `Generate release body` because `RELEASE_BODY.md` still carried the v0.27.8 heading (`release body template version (v0.27.8) does not match the current tag (v0.27.9); stale template detected`).
- This follow-up PR updates `RELEASE_BODY.md`, `docs/release-notes-0.27.9.md`, and this readiness note only; no source code changes.

## Remaining gates

- Merge this docs-only fix PR to `main` with a pinned merge commit.
- Move annotated tag `v0.27.9` to the corrected `main` commit so the Release workflow re-runs with the v0.27.9 template.
- Confirm `ci.yml` npm publish run `51151494978` completes (trusted publishing) and read back: GitHub release `v0.27.9` assets (65), npm `dist-tags.latest = 0.27.9`, `0.27.9` in `versions`, tarball HTTP 200.
