#!/usr/bin/env node
// Minimal OxideFox daemon client (Node 18+, no dependencies).
//
// Uses the line protocol on 127.0.0.1: one JSON-RPC 2.0 document per line.
//
//   node examples/node/oxidefox-client.mjs                 # health + capabilities
//   node examples/node/oxidefox-client.mjs traps.recent '{"limit":5}'

import { createConnection } from "node:net";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

/**
 * Open a connection to the daemon.
 * @param {number} [port] defaults to $OXIDEFOX_PORT or 9477
 * @returns {Promise<{ call: (method: string, params?: unknown) => Promise<any>, close: () => void }>}
 */
export function connect(port = Number(process.env.OXIDEFOX_PORT) || 9477) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port }, () => {
      const pending = new Map();
      let next = 1;
      createInterface({ input: socket }).on("line", (line) => {
        const msg = JSON.parse(line);
        const waiter = pending.get(msg.id);
        if (!waiter) return;
        pending.delete(msg.id);
        if (msg.error) waiter.reject(Object.assign(new Error(msg.error.message), { code: msg.error.code }));
        else waiter.resolve(msg.result);
      });
      resolve({
        call(method, params) {
          const id = next++;
          socket.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) })}\n`);
          return new Promise((res, rej) => pending.set(id, { resolve: res, reject: rej }));
        },
        close: () => socket.end(),
      });
    });
    socket.once("error", reject);
  });
}

async function main([method, params]) {
  let fox;
  try {
    fox = await connect();
  } catch {
    console.error('The daemon does not answer: start OxideFox (or "oxidefox-cli serve").');
    return 1;
  }
  try {
    if (method) {
      console.log(JSON.stringify(await fox.call(method, params ? JSON.parse(params) : undefined), null, 2));
      return 0;
    }
    const h = await fox.call("health.status");
    console.log(`OxideFox daemon ${h.version} (API ${h.api_version ?? "?"}), up ${h.uptime_secs} s, ${h.capability_count} capabilities`);
    for (const cap of await fox.call("capability.list")) console.log(`  ${cap.id}  ${cap.name}`);
    return 0;
  } catch (err) {
    console.error(`error: ${err.message}`);
    return 1;
  } finally {
    fox.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = await main(process.argv.slice(2));
