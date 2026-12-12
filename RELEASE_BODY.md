# oh-my-codex v0.22.65

## Summary

Patch release includes Desktop OMX hook dispatch, native child reopen preservation, and HTML entity decoding fixes.

## Key Improvements

### Hooks and Native Integration
- **FIX(HOOKS): DISPATCH DESKTOP OMX HOOKS AND PRESERVE NATIVE CHILD REOPEN (#4445):** Native OMX plugin dispatches hooks from Desktop standalone Codex chats with workspace pointer validation; saved child subagent records are restored and resumed correctly across Codex mode transitions.

### URL Reader
- **FIX(URL-READER): DECODE HTML ENTITIES ONLY ONCE (#4452):** HTML entity decoding no longer applies multiple passes, fixing duplicated entity sequences like `&amp;lt;` shown as `<` instead of `&lt;`.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.65`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @ev78394 and @cleoanka.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.64...v0.22.65

—
*[Release brought to you by the OMX team]*
