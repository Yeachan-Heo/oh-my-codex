# Using LongMemory's own MCP server

LongMemory ships its own MCP server, so you can use it with Codex directly. No
OMX adapter or OMX dependency is involved. LongMemory requires Node.js 20 or
newer.

Add this to your Codex MCP configuration (`~/.codex/config.toml` or the
project-scoped config):

```toml
[mcp_servers.longmemory]
command = "npx"
args = ["-y", "longmemory@2.1.6", "mcp", "--db", ".longmemory/project.db", "--project", "current"]
startup_timeout_sec = 60
```

Create the `.longmemory/` directory before starting Codex, or change `--db` to
an existing directory; LongMemory does not create the parent directory itself.
The `--db` path is relative to the directory Codex starts the server in, so use
an absolute path if you want every workspace to share one database.

Restart Codex after saving the config. Tested with LongMemory 2.1.6: the server
starts over stdio and advertises 16 tools, including `longmemory_ingest` and
`longmemory_recall`.

If LongMemory is installed globally or on `PATH`, use `command = "longmemory"`
with `args = ["mcp", "--db", ".longmemory/project.db", "--project", "current"]`
instead.
