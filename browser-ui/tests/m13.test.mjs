import test from "node:test";
import assert from "node:assert/strict";

import m13, {
  containsPath,
  createWorkspaceSwitcher,
  fingerprint,
  group,
  isLoopback,
  nextWorkspace,
  normalizePath,
  parseOrigin,
  partitionFor,
  probePorts,
} from "../src/capabilities/m13-git-repo-workspaces/index.mjs";
import { fnv1a } from "../src/core/color.mjs";

const names = (out) => out.workspaces.map((w) => w.name);

test("m13 sample keeps the documented contract", () => {
  const out = m13.executeSample({});
  assert.equal(out.repo, "oxidefox");
  assert.deepEqual(out.radarPorts, [3000, 5173, 8080]);
  assert.deepEqual(out.livePorts, [3000, 5173, 8080]);
  assert.equal(out.isolated, true);
  assert.deepEqual(
    { port: out.workspaces[0].port, bound: out.workspaces[0].bound, repo: out.workspaces[0].repo },
    { port: 3000, bound: true, repo: "oxidefox" },
  );
  assert.deepEqual(out.telemetry, { livePorts: [3000, 5173, 8080], workspaces: 4, tabs: 6 });
});

test("m13 paths, origins, and loopback detection", () => {
  assert.equal(normalizePath("/a//b/./c/../d/"), "/a/b/d");
  assert.equal(normalizePath("C:\\work\\app"), "c:/work/app");
  assert.equal(normalizePath("src/app"), null);
  assert.ok(containsPath("/a/b", "/a/b/c"));
  assert.ok(!containsPath("/a/b", "/a/bc"));
  assert.deepEqual(parseOrigin("http://user@LOCALHOST:5173/x?y"), { scheme: "http", host: "localhost", port: 5173 });
  assert.deepEqual(parseOrigin("https://[::1]/"), { scheme: "https", host: "[::1]", port: 443 });
  assert.equal(parseOrigin("http://h:99999/"), null);
  assert.ok(isLoopback("app.localhost"));
  assert.ok(!isLoopback("example.com"));
});

test("m13 grouping prefers the innermost repo and falls back to directories", () => {
  const out = group({});
  assert.deepEqual(names(out), ["oxidefox", "oxide-ui", "blog", "notes"]);
  assert.equal(out.tabs[1].workspace, "oxide-ui");
  assert.equal(out.tabs[2].via, "port");
  assert.equal(out.tabs[5].via, "moved");
  assert.equal(out.workspaces[3].kind, "directory");
  assert.deepEqual(out.conflicts.map((c) => c.kind), ["mismatch"]);
});

test("m13 port radar fingerprints servers and reports conflicts", () => {
  assert.equal(fingerprint({ "X-Powered-By": "Next.js" }, ""), "Next.js");
  assert.equal(fingerprint({}, '<script type="module" src="/@vite/client">'), "Vite");
  assert.equal(fingerprint(undefined, "<p>hi</p>"), "http");
  const out = group({
    ports: [3000, 8080, 5432],
    probes: [
      { port: 3000, open: true, status: 200, cwd: "/w/a" },
      { port: 3000, open: true, status: 200, cwd: "/w/b" },
      { port: 8080, open: false },
      { port: 5432, open: true },
    ],
    tabs: [{ url: "http://localhost:8080/" }],
  });
  assert.deepEqual(out.livePorts, [3000]);
  assert.deepEqual(out.conflicts.map((c) => c.kind), ["duplicate", "non-http", "offline"]);
  assert.deepEqual(names(out), ["a", "Unsorted"]);
});

test("m13 isolation partitions and localhost cookie risks", () => {
  const out = group({});
  assert.equal(out.isolation.sharedCookieRisks.length, 3);
  assert.equal(out.workspaces[0].partition, `oxf-${fnv1a("git:/home/dev/oxidefox")}`);
  assert.equal(partitionFor({ kind: "loose", root: null }), `oxf-${fnv1a("loose")}`);
  const off = group({ isolate: false });
  assert.equal(off.isolation.mode, "shared");
  assert.ok(off.warnings[0].includes("share localhost cookies"));
});

test("m13 probes loopback only and the switcher cycles workspaces", async () => {
  const seen = [];
  const fakeFetch = async (url) => {
    seen.push(url);
    if (url.includes(":5173")) {
      return { type: "basic", status: 200, headers: new Map([["server", "vite"]]), text: async () => "<html>" };
    }
    if (url.includes(":3000")) return { type: "opaque", status: 0 };
    throw new TypeError("connection refused");
  };
  const probes = await probePorts({ fetch: fakeFetch });
  assert.ok(seen.every((u) => u.startsWith("http://127.0.0.1:")));
  assert.deepEqual(probes[0], { port: 3000, open: true, status: 200, headers: {}, body: "" });
  assert.deepEqual(probes[1].headers, { server: "vite" });
  assert.deepEqual(probes[2], { port: 8080, open: false });

  const out = group({});
  assert.equal(nextWorkspace(out, "notes"), "oxidefox");
  assert.equal(nextWorkspace(out, "oxidefox", -1), "notes");

  const listeners = {};
  const doc = {
    addEventListener: (t, fn) => (listeners[t] = fn),
    removeEventListener: () => {},
    createElement: () => ({
      attrs: {},
      setAttribute(k, v) {
        this.attrs[k] = v;
      },
      addEventListener(t, fn) {
        this.onclick = fn;
      },
      append() {},
      remove() {},
    }),
  };
  const switched = [];
  const moved = [];
  const sw = createWorkspaceSwitcher({ ownerDocument: doc, append() {} }, out, {
    onSwitch: (n) => switched.push(n),
    onMove: (t, w) => moved.push([t, w]),
  });
  listeners.keydown({ altKey: true, code: "KeyW", shiftKey: false, preventDefault() {} });
  listeners.keydown({ altKey: true, code: "KeyW", shiftKey: true, preventDefault() {} });
  assert.deepEqual(switched, ["oxide-ui", "oxidefox"]);
  sw.selectTab("tab-5");
  sw.destroy();
});
