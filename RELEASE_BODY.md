# oh-my-codex v0.22.35

## Summary

Patch release includes supervision privacy refinements for redacting sensitive credentials in public issue drafts.

## Key Improvements

### Supervision Privacy
- **BOUND ROLLOUT HEADER READ AND REDACT CREDENTIALS IN ISSUE DRAFTS (FIXES #4234) (#4240):** Supervision issue drafts now redact GitHub tokens (ghp_, gho_, ghu_, ghs_, ghr_ prefixes and github_pat_ prefix) and AWS AKIA keys to prevent leaking sensitive credentials in public environments. Rollout header reads are also bounded to prevent unbounded memory consumption during payload parsing.

## Runtime Behavior

- **Supervision:** Issue drafts now safely redact GitHub tokens and AWS keys to prevent credential leakage in public contexts. Rollout header reads are bounded for safe payload handling.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.35`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch merged to main with two-parent merge commit.

## Contributors

Thanks to contributors for improved supervision privacy protections.

**Full Changelog**: [`v0.22.34...v0.22.35`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.34...v0.22.35)

—
*[Release brought to you by ev78394 and the OMX team]*
