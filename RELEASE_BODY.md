# oh-my-codex v0.26.0

Original target date: 2026-12-19

## Highlights

- **Throng read-only advisor in `omx ask`:** `omx ask throng "<prompt>"` adds a configured Throng model as a third provider advisor alongside Claude and Gemini, running a local Throng binary in read-only plan mode with the prompt supplied on stdin so option-like task text cannot change Throng flags. Users who want the pinned executable can opt in with `omx ask throng --via-mise "<prompt>"`, which uses mise on PATH to fetch and cache Throng 0.5.20 from GitHub via Aqua with project mise config disabled. `--agent-prompt` role resolution, provider exit status propagation, and local prompt/output artifacts match the existing ask workflow (#4731).
- **CI teardown stability:** The dispatcher-caller fixture now removes its `fixture-active` marker, waits for tracked runner, intermediate, and descendant heartbeat PIDs to exit (with a SIGKILL fallback), and retries recursive directory removal, eliminating the `ENOTEMPTY` race on Node 20 CI (#4758).

## Versioning

Minor bump from `0.25.3` to `0.26.0` per owner directives 2026-12-16. Included PRs: #4731, #4758. #4731 adds a new user-facing capability and CLI provider surface (`omx ask throng` plus the explicit `--via-mise` opt-in for pinned Throng execution), so this is a minor release rather than a patch; #4758 is a test-only CI teardown fix.

## Compatibility

No migration steps beyond running `omx update`. Existing Claude and Gemini `omx ask` behavior is unchanged. Throng requires a local binary on PATH or the explicit `--via-mise` opt-in; use it only on trusted repositories and review configured provider costs before sending repository context.

## Verification

Dev CI passed for candidate `21ab9eab2` (run `50520957754`); `release/v0.26.0` carries dev `ed4f24a67` via two-parent merge on top of `main` `aa004dfdd` (v0.25.3). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.26.0.md`.

## Contributors

Thanks to @Yeachan-Heo and @Mattbusel.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.25.3...v0.26.0
