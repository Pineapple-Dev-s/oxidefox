#!/usr/bin/env node
/**
 * hud-e2e.mjs — end-to-end check of the HUD ↔ daemon link, no browser needed.
 *
 * Spawns the real `oxidefox serve` binary on a free loopback port, then:
 *   1. drives the HUD's own `HudDaemon` client over a real WebSocket and checks
 *      that slot results match the in-process registry byte for byte;
 *   2. performs a raw WebSocket handshake with a `moz-extension://` Origin and
 *      checks the daemon counts it as an extension client;
 *   3. checks that a website Origin and a rebinding Host are refused;
 *   4. checks `oxidefox call` (line protocol) and `GET /health`.
 *
 * Usage: node scripts/hud-e2e.mjs [path/to/oxidefox]
 */

import { spawn, execFileSync } from "node:child_process";
import { createServer, connect } from "node:net";
import { request } from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { HudDaemon, localDispatch } from "../browser-ui/src/hud/daemon-client.mjs";

/**
 * Canonical JSON (sorted, snake_cased keys). The Rust JSON model sorts keys,
 * and m11 documents camelCase keys in JS vs snake_case in the daemon.
 */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .map((k) => [k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), k])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([snake, k]) => `${JSON.stringify(snake)}:${canonical(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = process.argv[2] ?? join(ROOT, "target/debug/oxidefox");

let failures = 0;
const check = (ok, label) => {
  console.log(`    ${ok ? "✓" : "✗"} ${label}`);
  if (!ok) failures += 1;
};

/** A free loopback port. */
const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

/** One raw HTTP request; resolves `{ status, body }`. */
const http = (port, { method = "GET", path = "/health", headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const sized = body ? { ...headers, "Content-Length": Buffer.byteLength(body) } : headers;
    const req = request({ host: "127.0.0.1", port, method, path, headers: sized }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve({ status: res.statusCode, body: data }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });

/** Raw WebSocket handshake; resolves the status line. */
const handshake = (port, headers) =>
  new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => {
      const lines = ["GET / HTTP/1.1", "Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Version: 13", "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==", ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)];
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
    });
    socket.once("data", (chunk) => {
      resolve(String(chunk).split("\r\n")[0]);
      socket.destroy();
    });
    socket.on("error", reject);
  });

if (typeof globalThis.WebSocket !== "function") {
  console.error("hud-e2e: needs a global WebSocket (Node.js 22 or newer).");
  process.exit(1);
}

const port = await freePort();
const daemon = spawn(BIN, ["serve", "--port", String(port)], { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((resolve, reject) => {
  daemon.stdout.once("data", resolve);
  daemon.once("exit", (code) => reject(new Error(`daemon exited early (${code})`)));
});

try {
  console.log(`HUD ↔ daemon end-to-end (127.0.0.1:${port})`);

  const client = new HudDaemon({ url: `ws://127.0.0.1:${port}/` });
  client.start();
  for (let i = 0; i < 50 && client.status.state !== "online"; i += 1) await new Promise((r) => setTimeout(r, 20));
  await client.refreshHealth();
  check(client.status.state === "online", "HudDaemon connects over WebSocket");
  check(client.status.health?.port === port && client.status.health?.capability_count === 15, "health.status reports the real port and 15 slots");
  let parity = true;
  for (const id of ["m01", "m02", "m03", "m04", "m05", "m06", "m07", "m08", "m09", "m10", "m11", "m12", "m13", "m14", "m15"]) {
    const { result, via } = await client.call("capability.execute", { id });
    const local = await localDispatch("capability.execute", { id });
    if (via !== "daemon" || canonical(result) !== canonical(local)) {
      parity = false;
      console.log(`      ${id}: via ${via}, results differ`);
    }
  }
  check(parity, "all 15 slots: daemon over WebSocket === in-process registry");
  client.stop();

  check((await handshake(port, { Host: `127.0.0.1:${port}`, Origin: "moz-extension://4b1d-test" })).includes("101"), "moz-extension:// origin is upgraded");
  check((await handshake(port, { Host: `127.0.0.1:${port}`, Origin: "https://evil.example" })).includes("403"), "website origin is refused (403)");
  check((await handshake(port, { Host: "evil.example" })).includes("421"), "DNS-rebinding host is refused (421)");

  const health = await http(port);
  const parsed = JSON.parse(health.body);
  check(health.status === 200 && parsed.clients.extension >= 1, "GET /health counts the extension client");
  const rpc = await http(port, { method: "POST", path: "/rpc", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) });
  check(rpc.status === 200 && JSON.parse(rpc.body).result === "pong", "POST /rpc answers");
  const line = execFileSync(BIN, ["call", "capability.describe", '{"id":"m15"}', "--port", String(port)], { encoding: "utf8" });
  check(JSON.parse(line).id === "m15", "oxidefox call (line protocol) answers");
} finally {
  daemon.kill();
}

if (failures) {
  console.log(`\nhud-e2e: FAIL (${failures})`);
  process.exit(1);
}
console.log("\nhud-e2e: PASS");
