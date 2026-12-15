# Inspect guidance before changing it

Run `omx guidance inspect` in the project or worktree root. It reads local guidance and reports what OMX can verify without starting a session, executing hooks or calling a model. It never repairs or refreshes files.

The default report measures existing files. Add `--plan` for the separate assembly and ownership report described below. `--explain` implies `--plan`.

```sh
omx guidance inspect
omx guidance inspect --plan --scope project --profile main --json
omx guidance inspect --profile native-child --explain native-delegation
omx guidance inspect --plan --profile worker --team example --worker worker-1
omx guidance inspect --plan --session example-session --json
```

By default the inventory covers both `CODEX_HOME/AGENTS.md` and the current directory's `AGENTS.md`. Use `--scope user` or `--scope project` to isolate one source. The persisted scope selects setup defaults. By default, config checks follow launch precedence. An explicit `CODEX_HOME` wins, followed by the nearest project setup when applicable, then the user home. `--scope project` checks the current directory's `.codex/config.toml` and `--scope user` checks the user config. Without recorded preferences the module plan assumes legacy installation and Team defaults to enabled unless overridden. `--explain` shows whether the renderer would select a known module. Legacy file contents remain opaque.

For a shared workspace, run the worker example from the leader root. The worker plan applies project skill shadowing to user guidance, then appends project guidance and the Team protocol. `--team` selects the shared file and `--worker` also checks the worker role file. In a separate worktree, run from that root to inspect its local guidance. The command never follows worktree paths from Team metadata. For main and native-child profiles, `--session` selects a single session overlay. After cleanup the overlay may be absent.

## Read a schema version 1 report

`mode` is `planned` by default. `observed-files` checks the selected Team or session artifact, including whether it exists. Each source has a logical `id`, `scope`, `channel`, `decision` and `reasonCode`. `inputBytes` measures the UTF-8 source. `contributedBytes` measures the filtered component in the worker plan. A user policy flag indicates the presence of a complete policy block. See the [guidance contract](prompt-guidance-contract.md) before editing ownership boundaries.

- `includedComponentBytes` sums planned worker inputs and the overlay. `assemblySeparatorBytes` accounts for joining newlines. Their sum is `plannedFileBytes`.
- `repeatedComponentBytes` counts additional matching managed components after filtering. The comparison excludes both inline and projected policy blocks. Planned file sizes include both kinds of policy and all repeated components. The repeat count cannot establish savings or precedence.
- `generatedFileBytes` measures the shared worker file or session overlay on disk. The separate role file can include the shared content, so its bytes appear only in the role row. `overlayBytes` isolates the planned worker protocol or measured session overlay.
- `projectDocMaxBytes` reports an explicit project document budget. `null` means unknown. Native discovery bytes, CLI argument selection, model consumption and actual tokens remain unknown without independent evidence.

Team and worker names start with a lowercase ASCII letter or digit and may contain lowercase ASCII letters, digits and hyphens. Team names allow up to 30 characters and worker names up to 64.

Warnings include a `nextStep` and allow exit status 0. Invalid selectors or incomplete reads, including symlink paths and invalid UTF-8 in a selected artifact, exit 1. JSON errors include `schemaVersion` and `findings` without partial totals.

## Share or compare results

Review `--json` output before attaching it to a bug. It omits absolute paths, selector values, policy digests and instruction text. File sizes and enabled features can still reveal installation details. Include your OMX version and the profile you selected. Keep raw guidance, config files and transcripts private. For a profile comparison, keep the workspace and scope fixed and compare source decisions and measured bytes separately from planned totals.
