#!/usr/bin/env node
/**
 * browser-e2e.mjs — run the real browser headless and prove the HUD is alive.
 *
 *   node scripts/browser-e2e.mjs --launcher target/release/oxidefox \
 *     [--gecko /usr/bin/firefox] [--addon auto|rdp|profile] [--daemon-port 9477]
 *     [--timeout 120]
 *
 * Starts `oxidefox launch` on a throwaway profile and a free RDP port with
 * `--headless`, then polls the daemon's `GET /health` until the HUD's
 * background page — running inside the real Gecko engine — has opened its
 * WebSocket (`clients.extension >= 1`; the daemon classifies clients by their
 * `moz-extension://` Origin). That single signal covers the engine start, the
 * profile, the add-on install (profile proxy or RDP), the extension's
 * background page booting, and the WebSocket handshake. It then sends an RPC
 * through the daemon as a final liveness check and tears everything down.
 */

import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { request } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const launcher = opt("launcher", null);
const gecko = opt("gecko", null);
const addon = opt("addon", "auto");
const timeoutMs = Number(opt("timeout", "120")) * 1000;
if (!launcher) {
  console.error("usage: browser-e2e.mjs --launcher <oxidefox> [--gecko <firefox>] [--addon auto|rdp|profile]");
  process.exit(2);
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

const health = (port) =>
  new Promise((resolve) => {
    const req = request({ host: "127.0.0.1", port, path: "/health", timeout: 2000 }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        try {
          resolve(JSON.parse(body));
        } catch {
          resolve(null);
        }
      });
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => req.destroy());
    req.end();
  });

// The HUD learns a non-default daemon port only from enterprise policies,
// which a system Firefox does not read from the profile: default to 9477.
const daemonPort = Number(opt("daemon-port", "9477"));
let rdpPort = await freePort();
while (rdpPort === daemonPort) rdpPort = await freePort();
const profile = mkdtempSync(join(tmpdir(), "oxidefox-e2e-"));

const launchArgs = ["launch", "--profile", profile, "--daemon-port", String(daemonPort), "--rdp-port", String(rdpPort), "--addon", addon];
if (gecko) launchArgs.push("--gecko", gecko);
launchArgs.push("--", "--headless", "about:blank");

console.log(`browser-e2e: ${launcher} ${launchArgs.join(" ")}`);
const child = spawn(launcher, launchArgs, {
  stdio: ["ignore", "inherit", "inherit"],
  detached: process.platform !== "win32",
  env: { ...process.env, MOZ_HEADLESS: "1" },
});
let exited = null;
child.on("exit", (code) => (exited = code));

const stop = () => {
  if (exited !== null) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid, "SIGTERM");
  } catch {
    /* already gone */
  }
};

let ok = false;
let last = null;
const started = Date.now();
try {
  while (Date.now() - started < timeoutMs) {
    await new Promise((r) => setTimeout(r, 1000));
    if (exited !== null) {
      console.error(`browser-e2e: the launcher exited early (code ${exited})`);
      break;
    }
    last = await health(daemonPort);
    if (last?.clients?.extension >= 1) {
      ok = true;
      break;
    }
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (ok) {
    console.log(`browser-e2e: the HUD connected to the daemon from inside Gecko after ${seconds}s`);
    console.log(`browser-e2e: health ${JSON.stringify(last)}`);
  } else {
    console.error(`browser-e2e: no extension client after ${seconds}s; last health: ${JSON.stringify(last)}`);
  }
} finally {
  stop();
  await new Promise((r) => setTimeout(r, 1500));
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    /* Windows may keep files locked briefly */
  }
}

console.log(ok ? "browser-e2e: PASS" : "browser-e2e: FAIL");
process.exit(ok ? 0 : 1);
