# oh-my-codex v0.32.1

Original target date: 2026-12-29

## Highlights

- **Autoresearch commands keep their closing quote:** An evaluator command in `sandbox.md` that ends in a quoted argument, such as `node -e "..."`, no longer loses its last quote. Outer quotes are removed only when the value starts and ends with the same quote character (#5053).
- **Quality gates report a bad `mode`:** A gate whose `mode` is empty or not a string is now reported as invalid instead of being treated as `blocking`. Leaving `mode` out still means `blocking` (#5057).
- **No false warning for `askuserQuestion`:** A run that ends by asking the user a question no longer logs a warning that `askuserQuestion` is a legacy value (#5054).

## Documentation and chores

- Brought the v0.32.0 release back into `dev` and set the version to 0.32.1 (#5052).
- Fixed an Ultragoal test that could fail intermittently and break the tests after it (#5055).

## Compatibility notes

- **Check quality gates that set `mode`:** a gate with an empty or non-string `mode`, such as `""` or `null`, used to run as `blocking`. It is now invalid and left out of the active gates. Set `mode` to `blocking` or `advisory`, or remove it to keep `blocking` (#5057).
- There are no other changes to configuration, hooks or command syntax.

## Versioning rationale

This is a patch release: it contains three fixes (#5053, #5054, #5057), a test-only change (#5055) and the dev sync (#5052).

## Merged PR inventory

- [#5052](https://github.com/Yeachan-Heo/oh-my-codex/pull/5052) chore(dev): sync dev with main v0.32.0 and bump base version to 0.32.1 (@Yeachan-Heo)
- [#5053](https://github.com/Yeachan-Heo/oh-my-codex/pull/5053) fix(autoresearch): only strip matching outer quotes in sandbox YAML frontmatter (@xqnode)
- [#5054](https://github.com/Yeachan-Heo/oh-my-codex/pull/5054) fix(runtime): recognize canonical askuserQuestion without legacy normalization warning (@xqnode)
- [#5055](https://github.com/Yeachan-Heo/oh-my-codex/pull/5055) test(ultragoal): keep T16 scheduled state changes inside the test (@Yeachan-Heo)
- [#5057](https://github.com/Yeachan-Heo/oh-my-codex/pull/5057) fix(config): reject empty and non-string quality gate mode values (@xqnode)

## Verification

`release/v0.32.1` is based on `dev` `654d9855f20ba9bc8343fdfdc04d7a2037e314f9`, with version metadata already at `0.32.1`. The compare range `v0.32.0..654d9855f20ba9bc8343fdfdc04d7a2037e314f9` has 6 commits and 5 PRs (#5052, #5053, #5054, #5055, #5057 listed above). `main` `72a60c2583f615c4bb7fa895439d03bc300bd36e` (the merged `v0.32.0` release PR #5051) is already an ancestor of `dev` via PR #5052 merge `7ffd439eceecad700bb29e4c0f06317ec6cbe286`. Dev CI run `52519031570` for `f567a84bd37f75a2ce6b067c70af9c470bbcd7de` completed successfully. Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.32.1`, and `RELEASE_BODY.md` carries the v0.32.1 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.32.1.md`.

## Contributors

Thanks to Bellman and @xqnode.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.32.0...v0.32.1
