# oh-my-codex v0.22.32

## Summary

Patch release includes simplified batch code-review skill workflow and narrowed Silver Rule for subagent re-review supervision.

## Key Improvements

### Code Review Workflow Simplification
- **SIMPLIFY BATCH CODE-REVIEW WORKFLOW PER #3491 (#4246):** Local scoped review remains the single approval authority; `@codex review` is now an optional trigger. Removed pinning, ledger and trigger machinery; simplified handoff safety by referencing templates/AGENTS.md directly.

### Subagent Supervision and Silver Rule
- **NARROW THE SILVER RULE TO CLEAN-START REVIEWERS WITH SAME-REVIEWER RE-REVIEW (#4251):** The Silver Rule supervision for automatic re-review on same-reviewer approval now triggers only when the previous reviewer is re-reviewing a clean-start candidate. Removed label-based silver-rule-lane-reuse supervision check and consolidated code-review skill continuation table for cleaner subagent tracking (refs #4250).

## Runtime Behavior

- **Code Review:** Local scoped review authority is preserved; `@codex review` comment remains optional.
- **Supervision:** Silver Rule re-review triggers apply only to clean-start candidates with same-reviewer approval, reducing noise in supervision tracking.
- **Handoff Safety:** Handoff safety now references the canonical templates/AGENTS.md instead of maintaining separate supervision machinery.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.32`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch merged to main with two-parent merge commit.

## Contributors

Thanks to contributors for code review workflow improvements and subagent supervision enhancements.

**Full Changelog**: [`v0.22.31...v0.22.32`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.31...v0.22.32)

—
*[repo owner's gaebal-gajae (clawdbot) 🦞]*
