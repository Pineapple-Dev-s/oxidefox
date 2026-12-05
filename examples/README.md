# Examples: talking to the OxideFox daemon

All examples are dependency-free and only talk to `127.0.0.1`. Start
OxideFox (or `oxidefox-cli serve`) first. The API is documented in
[`docs/API.md`](../docs/API.md).

| Folder | What | Run |
|---|---|---|
| [`python`](python) | a 60-line client over the line protocol (Python 3.8+) | `python3 examples/python/oxidefox_client.py` |
| [`node`](node) | the same in JavaScript (Node 18+) | `node examples/node/oxidefox-client.mjs` |
| [`mcp`](mcp) | a Model Context Protocol server, so AI agents can use OxideFox | see below |

Both clients print the daemon's health and capabilities, or call any method:

```sh
python3 examples/python/oxidefox_client.py traps.recent '{"limit": 5}'
node examples/node/oxidefox-client.mjs capability.execute '{"id": "m11", "query": "zen"}'
```

Set `OXIDEFOX_PORT` when the daemon is not on 9477 (`oxidefox-cli config get
daemon_port`).

## MCP server for AI agents

`examples/mcp/oxidefox-mcp.mjs` speaks MCP over stdio and exposes five
tools: `oxidefox_health`, `oxidefox_capabilities`,
`oxidefox_run_capability`, `oxidefox_recent_errors` (console errors of your
localhost pages, secrets redacted) and `oxidefox_vault_search`.

Add it to your agent's MCP configuration (Claude Desktop, Cursor, VS Code,
Zed… all use this shape), with the absolute path of your checkout or of
the extracted release:

```json
{
  "mcpServers": {
    "oxidefox": {
      "command": "node",
      "args": ["C:\\OxideFox\\examples\\mcp\\oxidefox-mcp.mjs"],
      "env": { "OXIDEFOX_PORT": "9477" }
    }
  }
}
```

Nothing leaves the computer: the server only calls the local daemon, and
every tool is read-only apart from running a capability, which is
deterministic and offline.
