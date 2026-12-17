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

test("MCP example: real tabs under the user's per-site rules, as a named agent", async () => {
  const { agentName, MODE_MEANING, VERSION } = await import("../../examples/mcp/oxidefox-mcp.mjs");
  const manifest = JSON.parse((await import("node:fs")).readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.equal(VERSION, manifest.version);
  // Agent names the browser accepts: 1-40 of [A-Za-z0-9._-].
  assert.equal(agentName("Claude Desktop"), "mcp-claude-desktop");
  assert.equal(agentName("  Cursor!!  v2 "), "mcp-cursor-v2");
  assert.equal(agentName(""), "mcp-agent");
  assert.equal(agentName(undefined), "mcp-agent");
  assert.equal(agentName("../../etc"), "mcp-etc");
  assert.equal(agentName("é"), "mcp-agent");
  const long = agentName("x".repeat(100));
  assert.equal(long.length, 40);
  for (const name of ["Claude Desktop", "a-", "x".repeat(100), "a".repeat(36) + "-bcd"]) assert.match(agentName(name), /^[a-z0-9._-]{1,40}$/);
  assert.equal(agentName("a".repeat(34) + "-bcd"), "mcp-" + "a".repeat(34) + "-b");
  assert.equal(agentName("a".repeat(35) + "-bcd"), "mcp-" + "a".repeat(35));
  assert.equal(agentName("a".repeat(36) + "-bcd"), "mcp-" + "a".repeat(36));

  const calls = [];
  const rules = { "*.bank.example": "deny", "github.com": "confirm_all", "*.google.com": "read" };
  const call = async (method, params) => {
    calls.push([method, params]);
    if (method === "browser.config.get") return { config: { agent_permissions: rules } };
    return { ok: method };
  };
  const session = {};
  await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "Claude Desktop" } } }, call, session);
  assert.equal(session.agent, "mcp-claude-desktop");
  const text = (r) => JSON.parse(r.result.content[0].text);

  const perm = async (site) => text(await handle({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "oxidefox_site_permission", arguments: { site } } }, call, session));
  assert.deepEqual(await perm("https://www.Bank.example/login"), { site: "www.bank.example", mode: "deny", rule: "*.bank.example", meaning: MODE_MEANING.deny });
  assert.equal((await perm("github.com")).mode, "confirm_all");
  assert.equal((await perm("https://mail.google.com/x")).mode, "read");
  assert.deepEqual(await perm("https://example.org"), { site: "example.org", mode: "ask", rule: null, meaning: MODE_MEANING.ask });
  assert.deepEqual(calls.at(-1), ["browser.config.get", null]);
  for (const mode of ["deny", "read", "confirm_all", "ask"]) assert.ok(MODE_MEANING[mode]);

  // Browse: the agent name comes from the session, never from the arguments.
  const browse = await handle({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "oxidefox_browse", arguments: { open: "https://developer.mozilla.org/" } } }, call, session);
  assert.equal(browse.result.isError, false);
  assert.deepEqual(calls.at(-1), ["browser.agent.act", { agent: "mcp-claude-desktop", open: "https://developer.mozilla.org/", actions: [] }]);
  await handle({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "oxidefox_browse", arguments: { actions: [{ type: "click", target: "n3" }], fingerprint: "f1" } } }, call, session);
  assert.deepEqual(calls.at(-1), ["browser.agent.act", { agent: "mcp-claude-desktop", actions: [{ type: "click", target: "n3" }], fingerprint: "f1" }]);
  const schema = TOOLS.find((t) => t.name === "oxidefox_browse").inputSchema;
  assert.equal(schema.additionalProperties, false);
  assert.ok(!("agent" in schema.properties), "an agent cannot pick another agent's name");
  assert.ok(!("permissions" in schema.properties), "nor send its own site rules");

  // Without initialize, a generic name.
  const fresh = {};
  await handle({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "oxidefox_browse", arguments: {} } }, call, fresh);
  assert.equal(calls.at(-1)[1].agent, "mcp-agent");
  await handle({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "oxidefox_agent_status", arguments: {} } }, call, fresh);
  assert.deepEqual(calls.at(-1), ["browser.agent.status", null]);
  // No tool changes settings.
  for (const tool of TOOLS) assert.ok(!/config\.set|config\.reset|agent\.unblock|agent\.done|agent\.next/.test(tool.method), tool.name);
});

test("MCP example: the daemon token goes in the Authorization header", async () => {
  const { daemonCall } = await import("../../examples/mcp/oxidefox-mcp.mjs");
  const seen = [];
  const fake = (status, body) => async (url, init) => (seen.push([url, init]), { status, json: async () => body });
  assert.deepEqual(await daemonCall(9477, "t0k", fake(200, { result: { ok: 1 } }))("health.status", null), { ok: 1 });
  assert.equal(seen[0][0], "http://127.0.0.1:9477/rpc");
  assert.equal(seen[0][1].headers.Authorization, "Bearer t0k");
  assert.deepEqual(JSON.parse(seen[0][1].body), { jsonrpc: "2.0", id: 1, method: "health.status", params: null });
  await daemonCall(9480, "", fake(200, { result: 1 }))("ping", null);
  assert.equal(seen[1][1].headers.Authorization, undefined);
  await assert.rejects(daemonCall(9477, "", fake(401, {}))("ping", null), /OXIDEFOX_TOKEN/);
  await assert.rejects(daemonCall(9477, "", fake(200, { error: { message: "nope" } }))("ping", null), /nope/);
  await assert.rejects(daemonCall(9477, "", async () => Promise.reject(new Error("refused")))("ping", null), /does not answer on 127\.0\.0\.1:9477/);
});

test("examples read the daemon's client token from the environment, then daemon-token.txt", async () => {
  const { defaultToken } = await import("../../examples/node/oxidefox-client.mjs");
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const home = mkdtempSync(join(tmpdir(), "oxidefox-token-"));
  try {
    assert.equal(defaultToken({ OXIDEFOX_TOKEN: " abc \n", OXIDEFOX_HOME: home }), "abc");
    assert.equal(defaultToken({ OXIDEFOX_HOME: home }), "");
    writeFileSync(join(home, "daemon-token.txt"), "s3cret\n");
    assert.equal(defaultToken({ OXIDEFOX_HOME: home }), "s3cret");
    assert.equal(defaultToken({ LOCALAPPDATA: join(home, "..", "nope") }), "");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
