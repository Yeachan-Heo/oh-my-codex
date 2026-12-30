# oh-my-codex v0.34.0

Original target date: 2026-12-30

## Highlights

- **Inspect the macOS state lock namespace:** `omx state locks inspect [--json]` is a new read-only command that reports the existing `.omx-state-locks` namespace and its `.identity.json` marker without taking a lease or creating either path. It distinguishes an absent or valid namespace from incomplete publication, unsafe ownership or type, a malformed or oversized marker, an identity mismatch, a legacy marker at risk after reboot or without enough boot evidence, unstable observations, unavailable APFS evidence, and platforms other than macOS. It exits 1 when the reported status is a failure. Run it from the directory where a state write was refused, with the same state-root selectors (#5086 by @kasparsj, for #5085).
- **`omx doctor` reports the state lock namespace on macOS:** doctor now adds a `State lock namespace` check on macOS using the same read-only inspection. On macOS, doctor can now exit 1 where it exited 0 before when this check fails. Inspection never repairs or deletes anything: it does not take a lease, initialize the namespace or marker, or modify either path. The macOS refusal error for a changed or mismatched lock namespace now points to `omx state locks inspect --json` and reminds you to preserve the namespace and marker together (#5086 by @kasparsj, for #5085).
- **`omx resume --codex-home <path>` checks the selected Codex home:** when `omx resume --codex-home <path>` launches Codex, the missing-SessionStart-hook readiness warning now inspects the Codex home chosen by `--codex-home` instead of the default home (#5087, #4524).

## Documentation and chores

- Documented `omx state locks inspect` and the macOS state lock namespace path in the troubleshooting guide (#5086).
- Brought the v0.33.1 release back into `dev` and set the base version to 0.33.2 (#5084).
- Added CLI and unit tests for lock namespace inspection, doctor output, marker classification, and the `resume --codex-home` SessionStart hook check (#5086, #5087).
- Updated the native session context warning tests for the selected `--codex-home` (#5087).

## Compatibility notes

- On macOS, `omx doctor` now includes a `State lock namespace` check and can exit 1 where it exited 0 before when the namespace or marker is incomplete, mismatched, malformed, unsafe, unstable, or unavailable. On platforms other than macOS, `omx state locks inspect` reports `unsupported` with a warning and exits 0, and doctor does not add a lock namespace check.
- Inspection never repairs or deletes anything. `omx state locks inspect` and the doctor check only read existing paths; they do not take a lease, initialize or repair the namespace or marker, or remove either path. When inspection reports a failure, preserve the namespace and marker together.
- No configuration or hook syntax changes are needed for existing setups.

## Versioning rationale

This is a minor release: #5086 adds a new user-facing command (`omx state locks inspect`), a new macOS `omx doctor` check that can change the exit code, and a new hint in the macOS refusal error. #5087 is a fix to the `--codex-home` hook readiness check, and #5084 is the dev sync with the base version bump to 0.33.2.

## Merged PR inventory

- [#5086](https://github.com/Yeachan-Heo/oh-my-codex/pull/5086) Diagnose APFS state lock namespace refusals on macOS (@kasparsj) (issue #5085)
- [#5087](https://github.com/Yeachan-Heo/oh-my-codex/pull/5087) fix(cli): check resume --codex-home for SessionStart hook readiness (#4524)
- [#5084](https://github.com/Yeachan-Heo/oh-my-codex/pull/5084) chore(dev): sync dev with main v0.33.1 and bump base version to 0.33.2

## Verification

`release/v0.34.0` is based on `dev` `8f2971347b7e4e2dcc431fc27769e14510df316f`, which already contains `main` `d56ab2e7c0d81f7a1afd0a509fb0b5dcad0bdbc8`. The range between `v0.33.1` and this release has 5 commits (1 merge commit) and 3 PRs (#5084, #5086, #5087 listed above). #5084 brought the v0.33.1 release back into `dev` and bumped the base version to 0.33.2. All local release gates and related tests passed; the local run details are recorded in `docs/qa/release-readiness-0.34.0.md`.

## Contributors

Thanks to @kasparsj.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.33.1...v0.34.0
