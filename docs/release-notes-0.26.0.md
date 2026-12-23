# oh-my-codex v0.26.0

Original target date: 2026-12-19

## Highlights

- **Throng read-only advisor in `omx ask`:** `omx ask throng "<prompt>"` adds a configured Throng model as a third provider advisor alongside Claude and Gemini, running a local Throng binary in read-only plan mode with the prompt supplied on stdin so option-like task text cannot change Throng flags. Users who want the pinned executable can opt in with `omx ask throng --via-mise "<prompt>"`, which uses mise on PATH to fetch and cache Throng 0.5.20 from GitHub via Aqua with project mise config disabled. `--agent-prompt` role resolution, provider exit status propagation, and local prompt/output artifacts match the existing ask workflow (#4731).
- **CI teardown stability:** The dispatcher-caller fixture now removes its `fixture-active` marker, waits for tracked runner, intermediate, and descendant heartbeat PIDs to exit (with a SIGKILL fallback), and retries recursive directory removal, eliminating the `ENOTEMPTY` race on Node 20 CI (#4758).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.
- Existing Claude and Gemini `omx ask` behavior is unchanged. Throng requires a local binary on PATH or explicit `--via-mise` opt-in; use it only on trusted repositories and review configured provider costs before sending repository context.

## Versioning rationale

Minor bump from `0.25.3` to `0.26.0` per owner directives 2026-12-16. Included PRs: #4731, #4758. #4731 adds a new user-facing capability and CLI provider surface (`omx ask throng` plus the explicit `--via-mise` opt-in for pinned Throng execution), so this is a minor bump rather than a patch; #4758 is a test-only CI teardown fix.

## Merged PR inventory

- [#4758](https://github.com/Yeachan-Heo/oh-my-codex/pull/4758) test: wait for dispatcher fixture processes before cleanup (@Yeachan-Heo)
- [#4731](https://github.com/Yeachan-Heo/oh-my-codex/pull/4731) feat(ask): run Throng as a read-only provider advisor (@Mattbusel)

Note: #4756 is the previous release PR for v0.25.3 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.26.0.md](./qa/release-readiness-0.26.0.md).
