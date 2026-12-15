#!/usr/bin/env node
// Minimal OxideFox daemon client (Node 18+, no dependencies).
//
// Uses the line protocol on 127.0.0.1: one JSON-RPC 2.0 document per line.
//
//   node examples/node/oxidefox-client.mjs                 # health + capabilities
//   node examples/node/oxidefox-client.mjs traps.recent '{"limit":5}'

import { readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

/**
 * The daemon's client token: $OXIDEFOX_TOKEN, else daemon-token.txt next to
 * the settings (the `daemon_token` setting, on by default).
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function defaultToken(env = process.env) {
  if (env.OXIDEFOX_TOKEN) return env.OXIDEFOX_TOKEN.trim();
  const home = env.OXIDEFOX_HOME || (env.LOCALAPPDATA ? join(env.LOCALAPPDATA, "OxideFox") : join(env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "oxidefox"));
  try {
    return readFileSync(join(home, "daemon-token.txt"), "utf8").trim();
  } catch {
    return "";
  }
}

/**
 * Open a connection to the daemon.
 * @param {number} [port] defaults to $OXIDEFOX_PORT or 9477
 * @param {string} [token] defaults to {@link defaultToken}
 * @returns {Promise<{ call: (method: string, params?: unknown) => Promise<any>, close: () => void }>}
 */
export async function connect(port = Number(process.env.OXIDEFOX_PORT) || 9477, token = defaultToken()) {
  const fox = await open(port);
  if (token) {
    try {
      await fox.call("auth", { token });
    } catch (err) {
      // A daemon without a token has no `auth` method (-32601): go on.
      if (err.code !== -32601) {
        fox.close();
        throw err;
      }
    }
  }
  return fox;
}

/**
 * @param {number} port
 * @returns {Promise<{ call: (method: string, params?: unknown) => Promise<any>, close: () => void }>}
 */
function open(port) {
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
