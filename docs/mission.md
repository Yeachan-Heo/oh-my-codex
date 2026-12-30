# `omx mission`

`omx mission` runs a simple prompt or checklist file as a sequential batch of `omx exec` tasks.

## Usage

```sh
omx mission ./mission.md --dry-run
omx mission run ./mission.md --continue-on-error -- --model gpt-5
omx mission status ./mission.md
omx mission resume ./mission.md -- --model gpt-5
omx mission mark ./mission.md --task task-002 --status blocked
omx mission rerun ./mission.md --task task-002
```

## Input format

Use one prompt per non-empty line. Markdown bullets, numbered lists, and task checkboxes are accepted. Headings are ignored.

To disable tasks, put `<!--` at the start of a line, before any task marker (indentation is fine). Mission skips leading comment blocks, including adjacent blocks, and reads any text after `-->` on the same line. An opener after a bullet or prompt text is literal: `- Do first <!-- hidden` **does not disable the following tasks**.

```md
# Release checklist
- [ ] Audit the failing test output and identify the smallest fix.
- [ ] Apply the fix and update focused tests.
- [ ] Summarize verification evidence for the PR.
```

## Behavior

- `omx mission <file>` and `omx mission run <file>` execute tasks in file order.
- Each task is passed to `omx exec` as its prompt. Arguments after `--` are forwarded to `codex exec` for every task.
- The run stops on the first failed task unless `--continue-on-error` is set.
- `omx mission plan <file>` or `--dry-run` validates parsing and writes the same durable summary without executing Codex.
- `omx mission status <file|slug>` reads an existing `summary.json` and prints the current task states without executing anything. Status counts include `passed`, `failed`, `skipped`, `blocked`, `needs-human-review`, and `planned`.
- `omx mission mark <file|slug> --task <id> --status <blocked|needs-human-review>` lets an operator preserve non-execution blockers in the durable summary without collapsing them into pass/fail/skipped.
- `omx mission resume <file>` reads the existing summary for that mission, skips tasks already marked `passed`, leaves `blocked` and `needs-human-review` tasks untouched for operator follow-up, treats stale `running` tasks as retryable, and continues failed/skipped/planned/pending tasks. The command exits non-zero when blocked/review/failure states remain.
- `omx mission rerun <file> --task <id>` reruns one specific task from the existing summary, including a previously failed, blocked, needs-human-review, or passed task. The command exits non-zero if the mission is still not fully passed afterward.

## Resuming a saved mission

`resume` and `rerun` verify that the supplied path matches the summary's recorded absolute `input_path` before running tasks or writing artifacts. The check compares pathnames after normalizing ordinary spellings such as `./`. Use the recorded spelling for paths supplied through symlinks or absolute paths containing `..` segments. The original path also works if the file is unavailable. Both commands execute the saved task prompts even after you edit the file. Use `plan` or `run` to load edits into a fresh snapshot.

The slug keeps letters and digits from any script, so `결제-개선.md` is stored under `.omx/missions/결제-개선/`. Choose a distinct `--slug <name>` when two checklist basenames normalize to the same slug. For a fresh mission, omit `--summary` or supply a new summary path. For recovery, reuse the selected `--slug` and any `--summary` path. The input path check applies to whichever summary these options select.

Version 1 summaries with a fully qualified absolute `input_path` work with the same check. If moving or renaming a project changes the input path, restore the original location to continue the saved mission or plan a fresh mission at the new location with a distinct slug and summary path. Plan a fresh mission if the saved input path is missing, invalid, or was already mislabeled by an earlier run.

## Artifacts

Each run writes operator-readable state under `.omx/missions/<slug>/`:

- `summary.json` — task list, per-task status, exit codes, counts, and forwarded Codex args.
- `ledger.jsonl` — append-style lifecycle events for the mission and each task.

Summary-level status is `running` while work is active, then `blocked` when any task is blocked, `needs-human-review` when any remaining task needs review, `failed` when any task failed, `passed` only when every task passed, and otherwise `planned`.

Use `--summary <path>` to write `summary.json` somewhere else. The ledger still stays under `.omx/missions/<slug>/ledger.jsonl`.
