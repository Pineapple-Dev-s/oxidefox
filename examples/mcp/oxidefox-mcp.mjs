#!/usr/bin/env node
// OxideFox MCP server: exposes the OxideFox daemon to AI agents that speak
// the Model Context Protocol (Claude Desktop, Cursor, VS Code, Zed…).
//
// Zero dependencies (Node 18+). The agent starts this script and talks to it
// over stdio (one JSON-RPC message per line); each tool call becomes a
// JSON-RPC call to the daemon's `POST /rpc` endpoint on 127.0.0.1.
//
//   node examples/mcp/oxidefox-mcp.mjs            # daemon on 9477
//   OXIDEFOX_PORT=9480 node examples/mcp/oxidefox-mcp.mjs
//   OXIDEFOX_TOKEN=… node examples/mcp/oxidefox-mcp.mjs   # another token than daemon-token.txt
//
// The daemon's client token (`daemon_token`, on by default) is read from
// $OXIDEFOX_TOKEN, else from daemon-token.txt next to the settings.
//
// See examples/README.md for the agent configuration snippet.

import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { defaultToken } from "../node/oxidefox-client.mjs";
// The same site rules the browser applies (in the release, `browser-ui/`
// sits beside `examples/`).
import { siteHost, siteMode } from "../../browser-ui/src/capabilities/m10-agent-tab-pilot/index.mjs";

/** MCP protocol revision this server implements. */
export const PROTOCOL_VERSION = "2025-06-18";

/** The OxideFox version this server ships with. */
export const VERSION = JSON.parse(readFileSync(new URL("../../browser-ui/manifest.json", import.meta.url), "utf8")).version;

/** What each per-site mode lets an agent do, for the agent to read. */
export const MODE_MEANING = Object.freeze({
  deny: "no access: the page is not shown and every action is refused",
  read: "read only: the page tree and read actions; clicks and typing are refused",
  confirm_all: "every click, focus, scroll or typing waits for the user's approval",
  ask: "actions run; secrets, irreversible commands and suspected prompt injections wait for the user's approval",
});

/**
 * The agent name OxideFox shows the user and remembers consent for:
 * `mcp-` and the MCP client's name (`clientInfo.name`), reduced to what the
 * browser accepts (1 to 40 letters, digits, `.`, `_` or `-`).
 * @param {unknown} clientName
 */
export function agentName(clientName) {
  const slug = String(clientName ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return `mcp-${slug || "agent"}`.slice(0, 40).replace(/[-.]+$/, "");
}

/** Tools offered to the agent, each mapped to one daemon method. */
export const TOOLS = Object.freeze([
  {
    name: "oxidefox_health",
    description: "Is the OxideFox daemon running? Version, uptime, memory, connected clients.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    method: "health.status",
    params: () => null,
  },
  {
    name: "oxidefox_capabilities",
    description: "List the 15 OxideFox capabilities (element stealer, error pipe, anti-slop X-ray…) with their ids.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    method: "capability.list",
    params: () => null,
  },
  {
    name: "oxidefox_run_capability",
    description: "Run one capability by id (m01–m15) with its parameters and return its JSON result. Deterministic and offline.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", pattern: "^m(0[1-9]|1[0-5])$", description: "capability id, e.g. m12" },
        params: { type: "object", description: "capability parameters (see capability.describe)" },
      },
      required: ["id"],
      additionalProperties: false,
    },
    method: "capability.execute",
    params: (args) => ({ ...(args.params ?? {}), id: args.id }),
  },
  {
    name: "oxidefox_recent_errors",
    description: "Console errors, unhandled rejections and 5xx responses captured from localhost pages (deduplicated, secrets redacted).",
    inputSchema: {
      type: "object",
      properties: {
        after: { type: "number", description: "only errors after this sequence number" },
        limit: { type: "number", description: "at most this many (default 50)" },
      },
      additionalProperties: false,
    },
    method: "traps.recent",
    params: (args) => ({ after: args.after ?? 0, limit: args.limit ?? 50 }),
  },
  {
    name: "oxidefox_vault_search",
    description: "Search the skills and prompts vault (design systems extracted from sites, saved prompts).",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        kind: { type: "string" },
        limit: { type: "number" },
      },
      required: ["query"],
      additionalProperties: false,
    },
    method: "vault.search",
    params: (args) => ({ query: args.query, kind: args.kind, limit: args.limit }),
  },
  {
    name: "oxidefox_site_permission",
    description:
      "What you may do on a site in OxideFox, by the user's per-site rules (agent_permissions): deny, read, confirm_all or ask. Read it before browsing; you cannot change it.",
    inputSchema: {
      type: "object",
      properties: { site: { type: "string", description: "an address or host, e.g. https://github.com/" } },
      required: ["site"],
      additionalProperties: false,
    },
    method: "browser.config.get",
    params: () => null,
    shape: (result, args) => {
      const rules = result?.config?.agent_permissions ?? {};
      const host = siteHost(args.site);
      const { mode, rule } = siteMode(host, rules);
      return { site: host, mode, rule, meaning: MODE_MEANING[mode] };
    },
  },
  {
    name: "oxidefox_browse",
    description:
      "Read and act on a real OxideFox tab under the user's supervision. Start with {open: url} or {} (the active tab) to get the page's accessibility tree; then send actions on its node ids (n12) with that answer's fingerprint. The user approves you once per page, sensitive actions are confirmed by the user, and per-site rules apply (see oxidefox_site_permission). Typed secrets are masked in answers.",
    inputSchema: {
      type: "object",
      properties: {
        open: { type: "string", description: "open this https address in a new background tab, which becomes your tab" },
        actions: {
          type: "array",
          maxItems: 24,
          items: {
            type: "object",
            properties: {
              type: { type: "string", enum: ["click", "focus", "read", "scroll", "type"] },
              target: { type: "string", description: "node id from the last tree, e.g. n12" },
              text: { type: "string", description: "for type" },
            },
            required: ["type", "target"],
            additionalProperties: false,
          },
        },
        fingerprint: { type: "string", description: "the fingerprint of the tree your node ids come from" },
      },
      additionalProperties: false,
    },
    method: "browser.agent.act",
    params: (args, session) => ({
      agent: session.agent,
      ...(args.open === undefined ? {} : { open: args.open }),
      actions: args.actions ?? [],
      ...(args.fingerprint === undefined ? {} : { fingerprint: args.fingerprint }),
    }),
  },
  {
    name: "oxidefox_agent_status",
    description: "Whether OxideFox accepts agent actions now, and which agents the user blocked (three refused prompts in a row block an agent until the user allows it again).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    method: "browser.agent.status",
    params: () => null,
  },
]);

/**
 * Answer one MCP message. `call(method, params)` performs a daemon call and
 * resolves to its `result` (or throws with the daemon's error message).
 * @param {{ id?: unknown, method?: string, params?: any }} message
 * @param {(method: string, params: unknown) => Promise<unknown>} call
 * @param {{ agent?: string }} [session] one per connection: the agent name
 *   taken from `initialize` (`mcp-agent` before it)
 * @returns {Promise<object | null>} the response, or null for notifications
 */
export async function handle(message, call, session = {}) {
  const { id, method, params } = message ?? {};
  const reply = (result) => ({ jsonrpc: "2.0", id, result });
  const fail = (code, text) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message: text } });
  if (id === undefined) return null; // notifications (initialized, cancelled…)
  switch (method) {
    case "initialize":
      session.agent = agentName(params?.clientInfo?.name);
      return reply({
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "oxidefox", version: VERSION },
        instructions:
          "Tools for the local OxideFox browser (127.0.0.1). oxidefox_browse acts on real tabs only with the user's approval and within the user's per-site rules; the other tools read. Nothing leaves the computer through this server.",
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === params?.name);
      if (!tool) return fail(-32602, `unknown tool: ${params?.name}`);
      try {
        const args = params.arguments ?? {};
        if (!session.agent) session.agent = agentName("");
        const raw = await call(tool.method, tool.params(args, session));
        const result = tool.shape ? tool.shape(raw, args) : raw;
        return reply({ content: [{ type: "text", text: JSON.stringify(result, null, 2) }], isError: false });
      } catch (err) {
        // Tool failures are results the agent can read, not protocol errors.
        return reply({ content: [{ type: "text", text: `OxideFox: ${err?.message ?? err}` }], isError: true });
      }
    }
    default:
      return fail(-32601, `method not found: ${method}`);
  }
}

/**
 * A daemon client over `POST /rpc`; `token` (the `daemon_token` setting,
 * when on) goes in the `Authorization` header.
 * @param {number} port
 * @param {string} [token]
 * @param {typeof fetch} [fetchImpl]
 */
export function daemonCall(port, token = "", fetchImpl = fetch) {
  let next = 1;
  return async (method, params) => {
    let res;
    try {
      res = await fetchImpl(`http://127.0.0.1:${port}/rpc`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ jsonrpc: "2.0", id: next++, method, params }),
      });
    } catch {
      throw new Error(`the daemon does not answer on 127.0.0.1:${port}; start OxideFox (or "oxidefox-cli serve")`);
    }
    if (res.status === 401) throw new Error("the daemon wants its token: start OxideFox (it writes daemon-token.txt) or set OXIDEFOX_TOKEN");
    const body = await res.json();
    if (body.error) throw new Error(body.error.message ?? "daemon error");
    return body.result;
  };
}

/** Serve MCP over stdio until stdin closes. */
async function main() {
  const port = Number(process.env.OXIDEFOX_PORT) || 9477;
  const call = daemonCall(port, defaultToken());
  const session = {};
  const lines = createInterface({ input: process.stdin });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } })}\n`);
      continue;
    }
    const response = await handle(message, call, session);
    if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
