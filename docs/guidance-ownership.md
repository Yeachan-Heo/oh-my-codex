# Keeping personal guidance through upgrades

Keep project instructions outside the `OMX:AGENTS:START` and `OMX:AGENTS:END` comments. Run `omx setup --scope project --merge-agents --dry-run` in the project to preview the merge. Remove `--dry-run` to apply it. Keep a copy of local edits before migrating an older installation.

## Choose one editable source per rule

| Source | How to use it |
| --- | --- |
| Existing project or user `AGENTS.md` | Keep user instructions outside a complete managed region. Use `--merge-agents` to refresh the region. |
| Standalone generated file | Enclose personal rules in a complete `USER:OMX:POLICY` block. Setup preserves these blocks and uninstall leaves them in the native entry point. |
| Project `.omx-policy.md` | Optional plain Markdown alongside the project `AGENTS.md`. Use project setup to project its contents into the generated section. The source survives cache purges. |
| `$CODEX_HOME/omx/user-policy.md` | Optional plain Markdown for user setup. The default Codex home is `~/.codex`. |
| Standalone `OMX:MODELS` table in a personal file | Keep local instructions outside the table. Setup records and refreshes only a recognized table. `--merge-agents` replaces it in place with the full managed region. Uninstall removes a tracked, unchanged table and keeps the surrounding text. |
| Directory scaffolds from `omx agents-init` | Edit the `OMX:AGENTS-INIT:MANUAL` section. To transfer a recognized root scaffold to setup, use `--merge-agents`. The manual section stays outside the new managed region. Further `agents-init` runs skip this root by default. If you merge in a child directory, setup keeps its lightweight scaffold intact. A parent `agents-init` skips that child by default until you uninstall the managed region. |

Example of an inline rule in a standalone generated file

```markdown
<!-- USER:OMX:POLICY:START -->
Run the documentation check after changing examples.
<!-- USER:OMX:POLICY:END -->
```

External policy files are read during setup. Use plain text without reserved OMX comments. Keep `USER:OMX:POLICY` blocks separate from generated `OMX:POLICY-SOURCE` blocks. If they overlap, setup and uninstall leave the file untouched. Review the projected content before sharing the resulting `AGENTS.md`. Removing an external source removes its projection on the next accepted refresh. Uninstall removes the projection but leaves the separate source in place. Neither Codex nor the worker needs to read that source again.

## Resolve a conflict

1. Save a copy of the current file and the ownership record at `.omx/agents-guidance.json` beside the target. Run `omx doctor` and inspect the reported location. Avoid `--purge` while recovering edits.
2. Check for orphaned, nested, reversed or duplicated delimiters. Restore a known matching version from Git or the setup backups. Interactive overwrite keeps a sibling `.AGENTS.md.bkup` with a numeric suffix when needed. Project backups for managed writes are under `.omx/backups/setup/`.
3. Compare the previous generated text, your local file and the incoming template. Move edits you want to keep to a user-owned source. Restore the previous generated section and retry a dry run. If the previous base is unavailable, keep the edited file and record in a separate backup, then create a project-owned `AGENTS.md` with the recovered rules and adopt it with `--merge-agents`.
4. Check the resulting diff before sharing the file. A second identical merge should leave it unchanged.

The versioned record stores scope, generator version and a SHA-256 digest of the managed region, and a generated base for comparison. Both inline policy and projected external instructions are omitted from the saved base. The digest detects local changes. The file structure and target path determine what OMX may touch. A mismatch, invalid record or incomplete boundary stops automatic replacement of the affected file, including forced refresh. A write updates the guidance file first and the record second. An interruption may require reviewing the pair on the next run.

A fresh checkout may contain `AGENTS.md` without the ignored `.omx/` record. When setup verifies an exact match for the generated file, managed region or standalone model table, it saves the missing record without rewriting `AGENTS.md`. A dry run leaves the record absent.

Legacy standalone files lack a previous digest. Setup recognizes known generated layouts conservatively. An unrecognized layout requires manual review. Setup and uninstall apply the same recognition check inside merged files. Unknown managed text stays on disk until you resolve the conflict.
