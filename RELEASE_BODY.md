# oh-my-codex v0.22.68

Released: 2026-12-13

## Highlights

- `omx mission` ignores multiline and adjacent HTML comment blocks instead of running their hidden tasks (#4463, #4465).
- Active run-state no longer carries a stale `lifecycle_outcome` (#4466).
- URL reader keeps the logical `final_url` and resolves each redirect hop once (#4467).
- The code-review skill binds PR reviews to the reviewed head SHA and tracks follow-up during the active session (#4402).

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Release checks and publication are verified separately by the release workflow.

## Contributors

Thanks to @nurlanmnn, @Yeachan-Heo, @xqnode, @xiaobai-Lethe, and @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.67...v0.22.68
