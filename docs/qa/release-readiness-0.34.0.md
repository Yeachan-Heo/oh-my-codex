# Release readiness: v0.34.0

## Compare range

- Previous tag: `v0.33.1` (`16e913ae561df26a1eb5e6b2b12f4b7810b7e2ee`).
- Dev source: `8f2971347b7e4e2dcc431fc27769e14510df316f` (also `origin/dev`).
- Main source: `d56ab2e7c0d81f7a1afd0a509fb0b5dcad0bdbc8` (`origin/main`), already an ancestor of `dev` `8f2971347b7e4e2dcc431fc27769e14510df316f`.
- Candidate branch: `release/v0.34.0`, based on `dev` `8f2971347b7e4e2dcc431fc27769e14510df316f` without rebase or reset.
- Compare inventory (`git log v0.33.1..HEAD`): 5 commits (1 merge commit), 3 PRs (#5084, #5086, #5087). #5084 carries the dev sync with v0.33.1 and the base version bump to 0.33.2.
- Versioning: minor release from `0.33.1` to `0.34.0` because #5086 adds a new user-facing command (`omx state locks inspect`), a new macOS `omx doctor` check that can change the exit code, and a new hint in the macOS refusal error. #5087 is a fix to the `--codex-home` hook readiness check; #5084 is the dev sync and base version bump. Included PRs: #5084, #5086, #5087.
- Version metadata: `package.json`, `package-lock.json` (root and `packages[""]`), `Cargo.toml`, `Cargo.lock` workspace members (`omx-api`, `omx-explore-harness`, `omx-mux`, `omx-runtime`, `omx-runtime-core`, `omx-sparkshell`), and `plugins/oh-my-codex/.codex-plugin/plugin.json` set to `0.34.0`.
- Prior release: v0.33.1 tag `16e913ae561df26a1eb5e6b2b12f4b7810b7e2ee`; publication status was not checked as part of this local preparation.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.34.0.md](../release-notes-0.34.0.md) (3 PRs in the compare range; author @kasparsj).
- Highlights: new read-only `omx state locks inspect [--json]` command reports the existing macOS APFS lock namespace and marker without taking a lease or modifying either path (#5086); macOS `omx doctor` adds a `State lock namespace` check and can now exit 1 where it exited 0 before, while inspection never repairs or deletes anything (#5086); macOS namespace refusal errors point to the new inspect command and remind you to preserve both paths together (#5086); `omx resume --codex-home <path>` checks the selected Codex home for missing SessionStart hooks instead of the default home (#5087); v0.33.1 was synced back into `dev` and the base version bumped to 0.33.2 (#5084).

## Local gates

- `npm ci`: completed (`node_modules` untracked and not committed).
- `npm run build`: passed.
- `npm run build:runtime`: passed (`omx-runtime` 0.34.0 built; build output untracked and not committed).
- `node dist/scripts/check-version-sync.js --tag v0.34.0`: passed (`package=0.34.0 workspace=0.34.0 tag=v0.34.0`).
- `npm run lint`: passed (1009 files checked; one Biome configuration deprecation notice about the `recommended` field, no lint errors).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (plugin mirror, capabilities lock, prompt guidance fragments, catalog docs).
- `npm run verify:prompt-guidance`: passed.
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets verified).
- Related tests: passed (74 passed, 18 skipped, 0 failed; skipped tests are macOS-only and were skipped on Linux).
  - `dist/cli/__tests__/state-locks.test.js`: 1 passed, 7 skipped, 0 failed.
  - `dist/state/__tests__/mode-binding-lease.test.js`: 42 passed, 11 skipped, 0 failed.
  - `dist/compat/__tests__/doctor-contract.test.js`: 2 passed, 0 skipped, 0 failed.
  - `dist/runtime/__tests__/bridge-memoization.test.js`: 5 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/native-session-context-warning.test.js`: 8 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/progressive-guidance-measure.test.js`: 16 passed, 0 skipped, 0 failed.
- Linux check of #5086 (disposable workspace and HOME):
  - `omx state locks inspect --json`: exit 0; `{"status":"unsupported","severity":"warn","message":"APFS lease namespace inspection is only supported on macOS."}`.
  - `omx doctor`: exit 0; no `State lock namespace` check appears on Linux; results were 13 passed, 7 warnings, 1 failed (the failed check was `Codex CLI` not found in the disposable HOME).
  - `omx state write --input '{"mode":"ralph","active":true,"current_phase":"executing"}' --json`: exit 0; `{"success":true,"mode":"ralph","path":"<workspace>/.omx/state/ralph-state.json"}`.
  - No Linux regression found in the changed code paths (`src/state/mode-binding-lease.ts`, `src/mcp/state-paths.ts`, `src/runtime/bridge.ts`, `src/hooks/session.ts`, `src/cli/doctor.ts`); inspection-specific behavior is platform-gated and normal Linux paths are unchanged.
- `git diff --check`: passed.
- `node dist/scripts/generate-release-body.js --template RELEASE_BODY.md --out <output> --current-tag v0.34.0 --previous-tag v0.33.1 --repo Yeachan-Heo/oh-my-codex`: passed using a temporary local tag removed immediately after the check (local output replaces the Contributors section with git shortlog names because the release tag is not published yet).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.33.1 HEAD`: passed.

## Known gaps

- CI run IDs for the dev commits and for this release PR are not available locally; record the release PR `CI Status` run ID after opening the PR.
- No publication, tag, push, or GitHub release was performed at doc time; all verification above is local.

## Remaining gates

- Open release PR `release/v0.34.0` -> `main` titled `release: v0.34.0` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.34.0` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.34.0` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.34.0` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.34.0`.
