# oh-my-codex v0.24.19

Original target date: 2026-12-18

## Highlights

- **Guidance inspection covers Team worker inputs:** `omx guidance inspect --profile worker --team <name> --worker` now runs the same read-only ownership-record, unverified-projection, and legacy-edit checks on `worker-input` sources that main and native-child inspection already reported, so worker `AGENTS.md` inputs expose ownership mismatches and missing records without writing files or echoing local edit text (#4719).
- **Inspect warns on unverified managed `AGENTS.md` edits:** `omx guidance inspect` now shares the baseline-less managed-section check used by refresh and doctor, warning when an `OMX:AGENTS` managed block lacks an ownership baseline and does not match a known pristine rendering, while projection-only files remain handled by the existing policy-projection warning (#4720).
- **Launch-time HUD split follows active state:** Launch-time HUD height now derives from the active ultragoal/team/native-agent layout, matching `omx hud --tmux`, and the same bounded height is applied when resizing or registering a reused HUD pane, so an active ultragoal launch gets a 3-line split instead of the hardcoded 2-line split (#4721).
- **Team routes review tasks to `code-reviewer`:** Team now selects `code-reviewer` for ordinary review and lint tasks, matching the catalog and the existing security review path, uses the same role in verification guidance and as the follow-up fallback after `test-engineer` and `verifier`, and leaves explicit role selection and legacy prompt files unchanged (#4723).

## Versioning

Patch bump from `0.24.18` to `0.24.19` per owner directives 2026-12-16. Included PRs: #4719, #4720, #4721, #4723. All are fixes to guidance inspection, launch-time HUD split sizing, and Team review routing without a new configuration source, new CLI surface, or new file/section, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `61cea9645fe67a477e2b4e1c53af4c27b7763ae3` (run `50358165702`, 4 merged fixes: #4719, #4720, #4721, #4723); `release/0.24.19` carries that dev candidate via two-parent merge on top of `main` `9120c92aff5b7686a3c2cac8697bf154fed41b3b` (v0.24.18). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.19.md`.

## Contributors

Thanks to @Yeachan-Heo and @shenyankm.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.18...v0.24.19
