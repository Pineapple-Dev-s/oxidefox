// The MCP server example (examples/mcp) answers the protocol without a
// daemon: tool calls go through an injected `call`.
import test from "node:test";
import assert from "node:assert/strict";

import { handle, TOOLS, PROTOCOL_VERSION } from "../../examples/mcp/oxidefox-mcp.mjs";

test("MCP example: initialize, list and call tools, report failures as results", async () => {
  const calls = [];
  const call = async (method, params) => {
    calls.push([method, params]);
    if (method === "traps.recent") throw new Error("daemon down");
    return { ok: method };
  };
  const init = await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, call);
  assert.equal(init.result.protocolVersion, PROTOCOL_VERSION);
  assert.deepEqual(init.result.capabilities, { tools: {} });
  assert.equal(await handle({ jsonrpc: "2.0", method: "notifications/initialized" }, call), null);
  const list = await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" }, call);
  assert.equal(list.result.tools.length, TOOLS.length);
  for (const tool of list.result.tools) {
    assert.match(tool.name, /^oxidefox_[a-z_]+$/);
    assert.equal(tool.inputSchema.type, "object");
    assert.ok(!("method" in tool), "internal fields stay private");
  }
  const run = await handle({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "oxidefox_run_capability", arguments: { id: "m12", params: { html: "<p>x</p>" } } } }, call);
  assert.equal(run.result.isError, false);
  assert.deepEqual(calls.at(-1), ["capability.execute", { html: "<p>x</p>", id: "m12" }]);
  const down = await handle({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "oxidefox_recent_errors", arguments: {} } }, call);
  assert.equal(down.result.isError, true);
  assert.match(down.result.content[0].text, /daemon down/);
  const unknown = await handle({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "nope" } }, call);
  assert.equal(unknown.error.code, -32602);
  assert.equal((await handle({ jsonrpc: "2.0", id: 6, method: "resources/list" }, call)).error.code, -32601);
});
