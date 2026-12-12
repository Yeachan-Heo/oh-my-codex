# oh-my-codex v0.22.66

Released: 2026-12-12

## Highlights

Task sizing and team decomposition now count Han, Hiragana, and Katakana characters individually, preserving embedded Latin words. Korean and other non-CJK tokens retain whitespace-based counting.

## Compatibility

Triage still counts words by splitting on whitespace. This release does not change triage routing.

## Merged PRs

- [#4456](https://github.com/Yeachan-Heo/oh-my-codex/pull/4456): Count CJK words for task sizing and team decomposition.
- [#4455](https://github.com/Yeachan-Heo/oh-my-codex/pull/4455): Back-merge v0.22.65 into dev (release maintenance).

## Verification

Dev CI passed for candidate `96c5020aeb464fa53d8627f325be226e80ee43e4`.

## Contributors

Thanks to the contributor who made this release possible: @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.65...v0.22.66
