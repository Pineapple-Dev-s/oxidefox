#!/usr/bin/env node
// Generate the OpenRPC description of the daemon (docs/openrpc.json) from
// the method tables of docs/API.md, so the two cannot drift apart:
//
//   node scripts/openrpc.mjs          write docs/openrpc.json
//   node scripts/openrpc.mjs --check  fail if docs/openrpc.json is stale
//
// API.md stays the reference; the OpenRPC file lets tools (playgrounds,
// client generators) read the same list. Zero dependencies.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Remove Markdown from a table cell: code spans, links, emphasis, escaped bars.
 * @param {string} cell
 * @returns {string}
 */
export function plain(cell) {
  return cell
    .replace(/\\\|/g, "|")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]*)\*\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Split a Markdown table row into cells, honouring `\|` and code spans.
 * @param {string} line
 * @returns {string[]}
 */
export function cells(line) {
  const out = [];
  let cur = "";
  let code = false;
  const body = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "\\" && body[i + 1] === "|") {
      cur += "\\|";
      i++;
    } else if (c === "`") {
      code = !code;
      cur += c;
    } else if (c === "|" && !code) {
      out.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

/**
 * The OpenRPC document for the methods tables of `apiMarkdown`.
 * @param {string} apiMarkdown the text of docs/API.md
 * @param {string} version the daemon version (Cargo workspace)
 * @returns {{ openrpc: string, info: object, servers: object[], methods: { name: string, summary: string, description: string, tags: { name: string }[], params: object[], result: object }[] }}
 */
export function openrpc(apiMarkdown, version) {
  const methods = new Map();
  let section = "";
  let inMethods = false;
  for (const line of apiMarkdown.split("\n")) {
    if (line.startsWith("## ")) inMethods = line.trim() === "## Methods";
    if (!inMethods) continue;
    if (line.startsWith("### ")) section = line.slice(4).trim();
    // The risk table repeats the methods; it describes none of them.
    if (section === "Who may call what") continue;
    if (!line.startsWith("| `")) continue;
    const [method, params = "", result = ""] = cells(line);
    // "`a` / `b`" rows describe two methods; "`m` with `{…}`" a variant.
    const names = [...method.matchAll(/`([a-z][a-z0-9_]*(?:\.[a-z][a-zA-Z0-9_]*)*)`/g)]
      .map((m) => m[1])
      .filter((name) => /^[a-z]/.test(name) && (name.includes(".") || name === "ping"));
    for (const name of names) {
      const entry = methods.get(name) ?? { name, summary: "", description: "", tags: [{ name: section }], params: [], result: { name: "result", schema: {} } };
      const variant = method.includes(" with ") ? `${plain(method)}: ` : "";
      const text = `${variant}${plain(result)}`;
      entry.description = entry.description ? `${entry.description}\n${text}` : text;
      if (!entry.summary) entry.summary = plain(result).split(/[;(]/)[0].trim().slice(0, 120);
      const p = plain(params);
      if (p && p !== "—" && entry.params.length === 0) entry.params.push({ name: "params", description: p, schema: { type: "object" } });
      methods.set(name, entry);
    }
  }
  return {
    openrpc: "1.2.6",
    info: {
      title: "OxideFox daemon",
      version,
      description: "JSON-RPC 2.0 over WebSocket, HTTP POST or newline-delimited TCP on 127.0.0.1. Generated from docs/API.md by scripts/openrpc.mjs; API.md is the reference.",
      license: { name: "MPL-2.0" },
    },
    servers: [{ name: "local daemon", url: "ws://127.0.0.1:9477/" }],
    methods: [...methods.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** The workspace version from Cargo.toml. */
function cargoVersion() {
  const toml = readFileSync(join(ROOT, "Cargo.toml"), "utf8");
  return /\nversion\s*=\s*"([^"]+)"/.exec(toml)?.[1] ?? "0.0.0";
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const out = join(ROOT, "docs", "openrpc.json");
  const text = `${JSON.stringify(openrpc(readFileSync(join(ROOT, "docs", "API.md"), "utf8"), cargoVersion()), null, 2)}\n`;
  if (process.argv.includes("--check")) {
    let current = "";
    try {
      current = readFileSync(out, "utf8");
    } catch {
      // Missing: stale.
    }
    if (current !== text) {
      process.stderr.write("docs/openrpc.json is stale: run node scripts/openrpc.mjs\n");
      process.exit(1);
    }
  } else {
    writeFileSync(out, text);
    process.stdout.write(`wrote docs/openrpc.json (${JSON.parse(text).methods.length} methods)\n`);
  }
}
