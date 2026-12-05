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
//
// See examples/README.md for the agent configuration snippet.

import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

/** MCP protocol revision this server implements. */
export const PROTOCOL_VERSION = "2025-06-18";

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
]);

/**
 * Answer one MCP message. `call(method, params)` performs a daemon call and
 * resolves to its `result` (or throws with the daemon's error message).
 * @param {{ id?: unknown, method?: string, params?: any }} message
 * @param {(method: string, params: unknown) => Promise<unknown>} call
 * @returns {Promise<object | null>} the response, or null for notifications
 */
export async function handle(message, call) {
  const { id, method, params } = message ?? {};
  const reply = (result) => ({ jsonrpc: "2.0", id, result });
  const fail = (code, text) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message: text } });
  if (id === undefined) return null; // notifications (initialized, cancelled…)
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "oxidefox", version: "0.7.0" },
        instructions: "Tools that read the local OxideFox browser daemon (127.0.0.1). Nothing leaves the computer.",
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === params?.name);
      if (!tool) return fail(-32602, `unknown tool: ${params?.name}`);
      try {
        const result = await call(tool.method, tool.params(params.arguments ?? {}));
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
 * A daemon client over `POST /rpc`.
 * @param {number} port
 */
export function daemonCall(port) {
  let next = 1;
  return async (method, params) => {
    let res;
    try {
      res = await fetch(`http://127.0.0.1:${port}/rpc`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: next++, method, params }),
      });
    } catch {
      throw new Error(`the daemon does not answer on 127.0.0.1:${port}; start OxideFox (or "oxidefox-cli serve")`);
    }
    const body = await res.json();
    if (body.error) throw new Error(body.error.message ?? "daemon error");
    return body.result;
  };
}

/** Serve MCP over stdio until stdin closes. */
async function main() {
  const port = Number(process.env.OXIDEFOX_PORT) || 9477;
  const call = daemonCall(port);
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
    const response = await handle(message, call);
    if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
