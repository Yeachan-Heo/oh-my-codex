# oh-my-codex v0.22.67

Released: 2026-12-12

## Highlights

- Per-turn session execution profiling exposes tool-call counts and tool time (#4289).
- Session search honors `--context 0` (#4457).
- Search and friction match the current directory exactly, excluding sibling path prefixes (#4460).
- GPT-6.3 Astra becomes the frontier default for Planner, Architect, and Critic (#4444).
- A test-only concurrent MDM fixture repair preserves the exact-four capture invariant (#4458).

## Compatibility

GPT-6.2 Astra remains selectable through explicit model overrides. Explicit project fragments retain substring matching; exact matching applies to the current-directory selection.

## Verification

Dev CI passed for candidate `061adc3c57c845a12b54d89175080bd7a500cffe`. Release checks and publication must complete separately.

## Contributors

Thanks to @hiSandog, @Oscar-Williams, @ev78394, and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.66...v0.22.67
