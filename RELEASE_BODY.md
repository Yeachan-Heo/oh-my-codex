# oh-my-codex v0.22.56

## Summary

Patch release includes IPv4-in-IPv6 loopback screening and TOML surrogate escape preservation.

## Key Improvements

### URL Reader IPv6 Screening
- **FIX(URL-READER): SCREEN EVERY IPV4-EMBEDDING IPV6 FORM BY ITS IPV4 ADDRESS (#4408):** `omx url read` now blocks loopback/private/metadata targets wrapped as IPv4-compatible (::a.b.c.d), NAT64 (64:ff9b::a.b.c.d) and RFC 6145 IPv4-translatable (::ffff:0:a.b.c.d) IPv6 addresses. Contributor: @doufuchuan.

### TOML Surrogate Escape Handling
- **FIX(UTILS): KEEP SURROGATE ESCAPES VERBATIM WHEN READING TOP-LEVEL TOML STRINGS (#4407):** \\uD800-\\uDFFF escapes are no longer decoded into lone surrogates that would silently become U+FFFD on write. Contributor: @doufuchuan.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.56`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @doufuchuan and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.55...v0.22.56

—
*[Release brought to you by the OMX team]*
