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

`examples/mcp/oxidefox-mcp.mjs` speaks MCP over stdio and exposes eight
tools: `oxidefox_health`, `oxidefox_capabilities`,
`oxidefox_run_capability`, `oxidefox_recent_errors` (console errors of your
localhost pages, secrets redacted), `oxidefox_vault_search`, and for real
tabs `oxidefox_site_permission`, `oxidefox_browse` and
`oxidefox_agent_status`.

`oxidefox_browse` reads and acts on a real tab through
[`browser.agent.act`](../docs/API.md#agents-on-real-tabs): you approve the
agent once per page, sensitive actions wait for you, and your per-site
rules apply. Set them in Settings > Agents (`agent_permissions`), e.g.
`{"*.mybank.example": "deny", "*.google.com": "read", "github.com":
"confirm_all"}`; sites without a rule are `ask`. The agent appears as
`mcp-<its name>` (Claude Desktop: `mcp-claude-desktop`), in the prompts, the
sidebar and `oxidefox agent-log`. `oxidefox_site_permission` lets it read
what it may do on a site before trying; no tool changes settings.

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

The daemon wants its client token (`daemon_token`, Settings > Agents, on by
default): the server, like the Node and Python clients, reads it from
`daemon-token.txt` next to the settings (`%LOCALAPPDATA%\OxideFox` on
Windows, or `$OXIDEFOX_HOME`), renewed at each launch. `"OXIDEFOX_TOKEN":
"<token>"` in `env` overrides it.

Nothing leaves the computer through this server: it only calls the local
daemon. Apart from `oxidefox_browse` (real tabs, as above) every tool reads,
or runs a capability, which is deterministic and offline. The real-tab
tools need OxideFox running (the daemon of `oxidefox-cli serve` alone does
not have them).
